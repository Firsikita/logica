// Deterministic, accelerated validation of the reference decision policies.
// This uses the same map geometry, portal system and cargo mechanics as the game.
// It emulates the Logica policies for testing without the remote Pyodide runtime.
import fs from 'node:fs';
import {PortalSystem} from './portal_system.js';
import {traceWallRay} from './portal_geometry.js';
import {updateCargoInteractions} from './cargo_mechanics.js';
import {decide} from './adaptive_policy.mjs';
import {trackLandmark} from './navigation_control.js';
const {hypot,cos,sin,atan2,abs,PI,min,max}=Math;
const dir=a=>({x:cos(a),y:sin(a)});
const angleDiff=(a,b)=>atan2(sin(a-b),cos(a-b));
function load(num,positions=null,decisionFrames=3){
  const raw=JSON.parse(fs.readFileSync(new URL(`./Level${num}.json`,import.meta.url)));
  const grid=Array.from({length:raw.height},(_,y)=>Uint8Array.from(raw.walls.slice(y*raw.width,(y+1)*raw.width),Number));
  const portals=new PortalSystem(grid,raw.portals);
  const robots=raw.robots.map((r,i)=>({...r,...(positions?.[i]||{}),memory:{ticks:0,stall:0,last_distance:0},lastDesire:{left_engine:0,right_engine:0},lastShotSignal:false,lastPortalExit:'',last_portal_exit:'',carrying_box:null,portal_cross_count:0}));
  const bodies=raw.beacons.map(b=>({...b,body_type:'beacon',box_state:b.is_box?'ground':undefined,carried_by:null}));
  const zone={...raw.areas[0],body_type:'area',is_active:true};bodies.push(zone);
  function scan(r, onlyLabel=null){
    const entries=[];
    for(const b of bodies){
      if(b.body_type==='beacon'&&(!b.is_box||b.box_state==='ground'))entries.push({label:b.name,object:b.is_box?'box':'beacon',x:b.x,y:b.y});
      else if(b.body_type==='area')entries.push({label:b.name,object:'zone',x:b.x,y:b.y});
    }
    for (const teammate of robots) {
      if (teammate.name!==r.name) entries.push({label:teammate.name,
        object:'robot',x:teammate.x,y:teammate.y});
    }
    for(const p of portals.getPortals()){
      const normal=p.segments[Math.floor(p.segments.length/2)]?.normal||{x:p.normal_x,y:p.normal_y};
      entries.push({label:p.color==='blue'?'BlueGate':'OrangeGate',object:'portal',x:p.x+normal.x*1.5,y:p.y+normal.y*1.5,aimX:p.x-normal.x*12,aimY:p.y-normal.y*12});
    }
    const visible=[];
    for(const e of entries){
      if (onlyLabel && e.label!==onlyLabel) continue;
      const dx=e.x-r.x,dy=e.y-r.y,d=hypot(dx,dy);
      if(d>230)continue;
      if(d>.1){const wall=traceWallRay(grid,r,{x:dx/d,y:dy/d});if(wall&&wall.distance<d-.8)continue;}
      const aimX=e.aimX??e.x,aimY=e.aimY??e.y;
      visible.push({...e,distance:hypot(aimX-r.x,aimY-r.y),angle:-angleDiff(atan2(aimY-r.y,aimX-r.x),r.angle)});
    }
    return visible;
  }
  function desire(r){
    const sights=scan(r);
    const portalHit=portals.findRayHit(r,dir(r.angle),200);
    const wallHit=traceWallRay(grid,r,dir(r.angle));
    const facingPortal=portalHit && (!wallHit || portalHit.distance<=wallHit.distance+0.51);
    const cargoBox=bodies.filter(b=>b.is_box);
    const zoneDist=hypot(zone.x-r.x,zone.y-r.y);
    const inZone=num===15 && zoneDist<zone.radius-4;
    const sensor={
      landmarks:sights,
      forward_distance:facingPortal?portalHit.distance:(wallHit?.distance??200),
      forward_object:facingPortal?'portal':(wallHit?'wall':'none'),
      mission:{boxes:cargoBox.map(b=>({name:b.name,delivered:b.box_state==='delivered'})),portal_pair_active:portals.isActive('blue')},
      self:{portal_gun_color:r.portal_gun||'',own_portal_exists:!!portals.getPortal(r.portal_gun),
        carrying_box:r.carrying_box||'',boxes_total:cargoBox.length,boxes_delivered:cargoBox.filter(b=>b.box_state==='delivered').length,
        last_portal_exit:r.last_portal_exit||'',portal_cross_count:r.portal_cross_count||0,in_goal_zone:inZone,
        navigation_blocked_target:r.navigationBlocked?.frames>0?r.navigationBlocked.label:''},
    };
    const out=decide(r.name,sensor,r.memory);
    r.memory=out.memory;
    r._debug={goal:out.memory.debug.mode,next:out.memory.debug.target,visible:sights.length,stall:out.memory.stall};
    return out.desire;
  }
  function tick(frame){
    for(const r of robots){
      if(frame%decisionFrames===0){
        r.lastDesirePortalCrossCount=r.portal_cross_count;
        r.lastDesire=desire(r);
        const shooting=r.lastDesire?.shoot_portal===1;
        if(shooting&&!r.lastShotSignal){r.lastShot=portals.shoot(r,[...robots,...bodies]);}
        r.lastShotSignal=shooting;
      }
    }
    // Apply movement and portal crossings to all robots, same physical formula as index.html
    for(const r of robots){
      const des=trackLandmark(r.lastDesire||{}, {
        landmarks:scan(r),
        self:{carrying_box:r.carrying_box||'',
          boxes_delivered:bodies.filter(b=>b.is_box&&b.box_state==='delivered').length,
          portal_cross_count:r.portal_cross_count||0,
          own_portal_exists:!!portals.getPortal(r.portal_gun),
          paired_portal_exists:!!portals.getPairedPortal(r.portal_gun),
          in_goal_zone:num===15&&hypot(zone.x-r.x,zone.y-r.y)<zone.radius-4},
        mission:{portal_pair_active:portals.isActive('blue')}
      },r);
      const vLeft=max(-1,min(1,des.right_engine||0));
      const vRight=max(-1,min(1,des.left_engine||0));
      const avg=(vLeft+vRight)/2,omega=(vRight-vLeft)/20;
      const newAngle=(r.angle+omega+2*PI)%(2*PI);
      const nx=r.x+avg*cos(newAngle),ny=r.y+avg*sin(newAngle);
      const old={x:r.x,y:r.y};r.angle=newAngle;
      const jump=portals.tryTeleport(r,old,{x:nx,y:ny},(x,y,entity,angle)=>{
        if(!portals.canOccupy(x,y,7))return true;
        const box=bodies.find(b=>b.carried_by===entity.name);
        return box&&!portals.canOccupy(x+17*cos(angle),y+17*sin(angle),6);
      });
      if(jump?.success){r.last_portal_exit=jump.exit;r.portal_cross_count++;}
      else if(!jump?.status){
        const isFree=(x,y)=>Math.floor(x)>=0&&Math.floor(y)>=0&&Math.floor(x)<raw.width&&Math.floor(y)<raw.height&&grid[Math.floor(y)][Math.floor(x)]!==1;
        if(isFree(nx,ny)){r.x=nx;r.y=ny;}
        else {if(isFree(nx,r.y))r.x=nx;if(isFree(r.x,ny))r.y=ny;}
      }
    }
    updateCargoInteractions(robots,bodies);
    if(num===14)return bodies.filter(b=>b.is_box&&b.box_state==='delivered').length===3;
    return robots.every(r=>hypot(zone.x-r.x,zone.y-r.y)<zone.radius);
  }
  return {robots,bodies,grid,portals,scan,tick,zone,raw};
}
export function simulate(num,positions=null,limit=38000,diagnostics=false,decisionFrames=3){
  const t=performance.now();const s=load(num,positions,decisionFrames);
  let win=false,frame=0;
  for(;frame<limit;frame++){
    win=s.tick(frame);
    if(diagnostics&&frame%500===0)console.log('frame',frame, 'visible',s.scan(s.robots[0]).map(v=>[v.label,+v.distance.toFixed(0)]),s.robots.map(r=>[r.name,r.x.toFixed(1),r.y.toFixed(1),r._debug?.goal,r._debug?.next,r.carrying_box,r.lastShot?.status,r.portal_cross_count, r.memory?.stall, r.memory?.debug, r.lastDesire?.left_engine?.toFixed(2),r.lastDesire?.right_engine?.toFixed(2),r.angle.toFixed(2)]),s.bodies.filter(b=>b.is_box).map(b=>[b.name,b.box_state]));
    if(win)break;
  }
  return {win,frame,ms:Math.round(performance.now()-t),robots:s.robots.map(r=>({name:r.name,x:r.x.toFixed(1),y:r.y.toFixed(1),goal:r._debug?.goal,next:r._debug?.next,teleports:r.portal_cross_count,shot:r.lastShot?.status,nav:r.navigation?.label||null,blocked:r.navigationBlocked?.label||null})),cargo:s.bodies.filter(b=>b.is_box).map(b=>({name:b.name,state:b.box_state})),portals:s.portals.getPortals().map(p=>p.color),
    portalPositions:s.portals.getPortals().map(p=>({color:p.color,x:p.x,y:p.y}))};
}
if(process.argv[1]?.endsWith('reference_simulation.mjs')){
 for(const n of process.argv[2]?[+process.argv[2]]:[14,15])console.log('RUN',n,simulate(n,null,35000,true));
}
