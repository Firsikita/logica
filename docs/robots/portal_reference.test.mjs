import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {decide} from './adaptive_policy.mjs';
const source=name=>readFileSync(new URL(name,import.meta.url),'utf8');
const sensor=(landmarks=[],extra={})=>({
  forward_distance:100,forward_object:'none',landmarks,
  mission:{portal_pair_active:true,boxes:[{name:'BoxA',delivered:false}]},
  self:{portal_gun_color:'',own_portal_exists:false,carrying_box:'',
    last_portal_exit:'',portal_cross_count:0,boxes_total:1,boxes_delivered:0,
    in_goal_zone:false},...extra
});

test('reference Logica does not contain a hard-coded route atlas',()=>{
  for(const n of ['portal_preset.l','portal_guns.l']){
    const code=source(n);
    assert.doesNotMatch(code,/\bCost\s*\(/);
    assert.doesNotMatch(code,/\b(?:Waypoint|Coordinate|Position)\s*\(/);
    assert.match(code,/@Ground\(NewDistance\)/);
    assert.match(code,/@Ground\(NewFrontierDistance\)/);
  }
});

test('standing at the same landmark for 200 decisions is ONE visit',()=>{
  const s=sensor([
    {label:'N021',object:'beacon',distance:10,angle:0},
    {label:'N022',object:'beacon',distance:76,angle:.1}
  ]);
  let m={};
  for(let i=0;i<200;i++)m=decide('Courier',s,m).memory;
  assert.equal(m.visits.N021,1);
  assert.equal(m.near,'N021');
  // A stationary test sensor cannot prove forward progress. After 200
  // identical readings a safe controller is allowed to enter recovery.
  assert.notEqual(m.waypoint,'N021');
  assert.equal(m.step,200);
});

test('re-entering a landmark counts one additional visit, but does not repeat while standing',()=>{
  const a={label:'N021',object:'beacon',distance:9,angle:0};
  const b={label:'N022',object:'beacon',distance:70,angle:0};
  let m=decide('Courier',sensor([a,b]),{}).memory;
  for(let i=0;i<10;i++)m=decide('Courier',sensor([b]),m).memory;
  m=decide('Courier',sensor([a,b]),m).memory;
  assert.equal(m.visits.N021,2);
  for(let i=0;i<30;i++)m=decide('Courier',sensor([a,b]),m).memory;
  assert.equal(m.visits.N021,2);
});

test('previous zero-distance frontier is invalidated once its marker is visited',()=>{
  let old=decide('Courier',sensor([
    {label:'N046',object:'beacon',distance:80,angle:0},
    {label:'N047',object:'beacon',distance:90,angle:0}]),{}).memory;
  assert.equal(old.frontiers.N046,0);
  const arrived=sensor([
    {label:'N046',object:'beacon',distance:8,angle:0},
    {label:'N047',object:'beacon',distance:70,angle:0}
  ]);
  old=decide('Courier',arrived,old).memory;
  assert.equal(old.visits.N046,1);
  assert.notEqual(old.frontiers.N046,0,'a visited beacon must not remain a zero-cost frontier');
});

test('when the task changes, previous waypoint is not held',()=>{
  const a={label:'N022',object:'beacon',distance:65,angle:.1};
  const box={label:'BoxA',object:'box',distance:38,angle:-.2};
  let m=decide('Courier',sensor([a,box]),{}).memory;
  assert.equal(m.waypoint,'BoxA');
  const carried=sensor([a],{self:{...sensor().self,carrying_box:'BoxA'}});
  m=decide('Courier',carried,m).memory;
  assert.equal(m.phase,'BlueGate');
  assert.notEqual(m.waypoint,'BoxA');
});

test('starting on the orange side infers the right gate without a crossing',()=>{
  const orange={label:'OrangeGate',object:'portal',distance:82,angle:0};
  const s=sensor([orange]);
  const m=decide('Courier',s,{}).memory;
  assert.equal(m.side,'orange');
  assert.equal(m.phase,'OrangeGate');
  assert.equal(m.waypoint,'OrangeGate');
});

test('finish stage does not navigate back through the orange exit',()=>{
  const orange={label:'OrangeGate',object:'portal',distance:25,angle:0};
  const node={label:'N060',object:'beacon',distance:75,angle:0};
  const s=sensor([orange,node],{mission:{portal_pair_active:true,boxes:[]},
    self:{...sensor().self,portal_gun_color:'blue',own_portal_exists:true,
      portal_cross_count:1,last_portal_exit:'orange',boxes_total:0}});
  const m=decide('Alpha',s,{}).memory;
  assert.equal(m.phase,'Finish');
  assert.notEqual(m.waypoint,'OrangeGate');
});

test('Alpha finds Gamma, then shoots near the teammate without launch markers',()=>{
  const s=sensor([{label:'Gamma',object:'robot',distance:55,angle:0}],{
    forward_object:'wall',forward_distance:70,
    mission:{portal_pair_active:false,boxes:[]},
    self:{...sensor().self,portal_gun_color:'blue',own_portal_exists:false,boxes_total:0}
  });
  assert.equal(decide('Alpha',s,{}).memory.phase,'Gamma');
  assert.equal(decide('Alpha',s,{}).desire.shoot_portal,1);
  assert.equal(decide('Alpha',s,decide('Alpha',s,{}).memory).desire.shoot_portal,0);
  assert.equal(decide('Alpha',sensor([{label:'Gamma',object:'robot',distance:160,angle:0}],{
    mission:{portal_pair_active:false,boxes:[]},
    self:{...sensor().self,portal_gun_color:'blue',boxes_total:0}
  }),{}).desire.shoot_portal,0);
});

test('Beta shoots near Finish and Gamma waits for the portal pair',()=>{
  const s=sensor([{label:'Finish',object:'zone',distance:54,angle:0}],{
    forward_object:'wall',forward_distance:76,
    mission:{portal_pair_active:false,boxes:[]},
    self:{...sensor().self,portal_gun_color:'orange',boxes_total:0,in_goal_zone:true}
  });
  assert.equal(decide('Beta',s,{}).memory.phase,'Finish');
  assert.equal(decide('Beta',s,{}).desire.shoot_portal,1);
  const farWall={...s,forward_distance:155};
  assert.equal(decide('Beta',farWall,{}).desire.shoot_portal,0);
  const wait=sensor([{label:'N097',object:'beacon',distance:43,angle:0}],{
    mission:{portal_pair_active:false,boxes:[]},
    self:{...sensor().self,portal_gun_color:'',boxes_total:0}
  });
  const out=decide('Gamma',wait,{});
  assert.equal(out.memory.phase,'WaitForPair');
  assert.equal(out.desire.left_engine,0);
  assert.equal(out.desire.right_engine,0);
});

test('nearby landmarks are both marked visited, regardless of AnyValue ordering',()=>{
  const s=sensor([{label:'N069',object:'beacon',distance:8,angle:0},
    {label:'N093',object:'beacon',distance:9,angle:0},
    {label:'N092',object:'beacon',distance:18,angle:0}]);
  const m=decide('Courier',s,{}).memory;
  assert.equal(m.visits.N069,1);
  assert.equal(m.visits.N093,1);
  assert.equal(m.visits.N092,0);
});

test('navigation goals are not replaced by unrelated previously visible zone',()=>{
  const depot={label:'Depot',object:'zone',distance:12,angle:0};
  const marker={label:'N070',object:'beacon',distance:45,angle:0};
  const s=sensor([depot,marker],{self:{...sensor().self,
    portal_cross_count:1,last_portal_exit:'orange',carrying_box:''}});
  const m=decide('Courier',s,{phase:'OrangeGate',waypoint:'Depot'}).memory;
  assert.notEqual(m.waypoint,'Depot');
});


test('reference Logica does not steer blindly for 18 SQL decisions after a crossing',()=>{
    for(const name of ['portal_preset.l','portal_guns.l']) {
        const code=source(name);
        assert.doesNotMatch(code,/clearance_ticks/);
        assert.doesNotMatch(code,/ExitPortal\(\)/);
    }
});
