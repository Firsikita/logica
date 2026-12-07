/*
 * Test-side model of the *documented* Logica reference policy.
 * No level coordinates or wall grid are available to this function.
 * NOTE: This is NOT a Logica/DuckDB executor; browser validation is separate.
 */
const {abs,cos,min,max}=Math;
const locate=(landmarks,label)=>landmarks.find(s=>s.label===label);
const pickMin=(xs,score)=>xs.reduce((best,x)=>!best||score(x)<score(best)?x:best,null);
export function decide(robotName,sensor,previous={}) {
  const old=previous||{};
  const sights=sensor.landmarks||[];
  const visits={...(old.visits||{})};
  for(const sight of sights.filter(s=>s.object!=='robot'))visits[sight.label]??=0;
  const edges={...(old.edges||{})};
  const near=sights.find(s=>(s.object==='beacon'||s.object==='box')&&s.distance<11)?.label||'';
  const entering=sights.filter(s=>s.object==='beacon'&&s.distance<11&&old.near!==s.label);
  const frontierBump=entering.some(s=>visits[s.label]===0)?1:0;
  for(const s of entering)visits[s.label]=(visits[s.label]||0)+1;
  for(const a of sights){
    if(a.object==='robot'||a.distance>=26)continue;
    for(const b of sights){
      if(b.object==='robot'||b.distance>=220||a.label===b.label)continue;
      const sq=a.distance*a.distance+b.distance*b.distance-2*a.distance*b.distance*cos(a.angle-b.angle);
      const d=Math.sqrt(max(0,sq));
      if(d<=8||d>=225)continue;
      const key=[a.label,b.label].sort().join('|');
      edges[key]=min(edges[key]??Infinity,d);
    }
  }
  const carry=sensor.self.carrying_box||'';
  const gun=sensor.self.portal_gun_color||'';
  const active=sensor.mission.portal_pair_active;
  const observedSide=sights.some(s=>s.label==='OrangeGate')?'orange':sights.some(s=>s.label==='BlueGate')?'blue':'';
  const side=(sensor.self.portal_cross_count||0)>0?(sensor.self.last_portal_exit||''):(observedSide||old.side||'');
  let phase,goals;
  if(sensor.self.boxes_total>0){
    if(carry){phase=side==='orange'?'Depot':'BlueGate';goals=[phase];}
    else if(side==='orange'){phase='OrangeGate';goals=[phase];}
    else{phase='Boxes'+sensor.self.boxes_delivered;goals=sensor.mission.boxes.filter(b=>!b.delivered).map(b=>b.name);}
  }else{
    if(gun&&!sensor.self.own_portal_exists)phase=gun==='blue'?'Gamma':'Finish';
    else if(!gun&&!active)phase='WaitForPair';
    else if(gun!=='orange'&&side!=='orange'&&!sensor.self.in_goal_zone)phase='BlueGate';
    else phase='Finish';
    goals=[phase];
  }
  const changed=phase!==old.phase;
  const graph=new Map();
  function add(u,v,w){if(!graph.has(u))graph.set(u,[]);graph.get(u).push([v,w]);}
  for(const [key,w] of Object.entries(edges)){const [a,b]=key.split('|');add(a,b,w);add(b,a,w);}
  // Portal traversal is a change of mission phase, not a graph shortcut.
  const frontierEpoch=(old.frontierEpoch||0)+frontierBump;
  const frontierOld={...(frontierBump?{}:(old.frontiers||{}))};
  for(const [label,d] of Object.entries(frontierOld))
    if(d===0 && (visits[label]||0)>0)delete frontierOld[label];
  const frontiers={...frontierOld};
  // New frontier seeds are learned labels, NOT level coordinates.
  for(const [label,n] of Object.entries(visits))
    if(label.startsWith('N') && n===0)frontiers[label]=0;
  for(const [u,w] of Object.entries(frontierOld))for(const [v,d] of graph.get(u)||[])
    frontiers[v]=min(frontiers[v]??Infinity,w+d);
  const lastCosts=!changed?old.distances||{}:{};
  const distances={...lastCosts};
  for(const g of goals)distances[g]=0;
  for(const [u,w] of Object.entries(lastCosts))for(const [v,d] of graph.get(u)||[])
    distances[v]=min(distances[v]??Infinity,w+d);
  const reached=(!changed&&old.waypoint)?sights.find(s=>s.label===old.waypoint&&s.object!=='portal'&&s.object!=='zone'&&!goals.includes(s.label)&&s.distance<10)?.label||'':'';
  const blockedActive=(old.blockedTicks||0)>0;
  const sensorBlocked=sensor.self.navigation_blocked_target||'';
  const recentActive=(old.recentTicks||0)>0;
  const permitted=s=>s.label!==sensorBlocked&&(!blockedActive||s.label!==old.blocked);
  const oldTarget=(!changed)?sights.find(s=>s.label===old.waypoint&&s.label!==reached&&(s.object==='beacon'||goals.includes(s.label))&&permitted(s)):null;
  const direct=pickMin(sights.filter(s=>goals.includes(s.label)&&permitted(s)),s=>s.distance);
  const route=pickMin(sights.filter(s=>
    (s.distance>11||goals.includes(s.label)||s.object==='portal')&&
    s.label!==reached&&(s.object==='beacon'||goals.includes(s.label))&&permitted(s)&&
    (!recentActive||s.label!==old.recent||goals.includes(s.label)||s.object==='portal')&&
    distances[s.label]!==undefined
  ),s=>s.distance+distances[s.label]-(goals.includes(s.label)?26:0));
  const exploreRoute=pickMin(sights.filter(s=>s.distance>11 &&
    s.object==='beacon' && permitted(s) &&
    (!recentActive||s.label!==old.recent) && frontiers[s.label]!==undefined
  ),s=>s.distance+frontiers[s.label]);
  const explore=pickMin(sights.filter(s=>s.distance>11&&(s.object==='beacon'||goals.includes(s.label))&&permitted(s)&&
    (!recentActive||s.label!==old.recent)
  ),s=>(visits[s.label]||0)*140+s.distance*.5);
  const next=oldTarget||direct||route||exploreRoute||explore;
  const target=next?.label||'';
  const oldStall=(old.stall||0);
  const stall=(next&&target===old.lastTarget&&!changed&&abs(next.angle)<.42&&next.distance>(old.lastRange||0)-.28&&next.distance>30)?oldStall+1:0;
  const recoverTicks=oldStall>14?20:max(0,(old.recoverTicks||0)-1);
  const blocked=oldStall>14?old.waypoint:(old.blocked||'');
  const blockedTicks=oldStall>14?110:max(0,(old.blockedTicks||0)-1);
  const recent=reached||old.recent||'';
  const recentTicks=reached?100:max(0,(old.recentTicks||0)-1);
  const memory={step:(old.step||0)+1,phase,side,waypoint:target,lastTarget:target,
    lastRange:next?.distance||0,stall,recoverTicks,blocked,blockedTicks,
    near,recent,recentTicks,crossCount:sensor.self.portal_cross_count||0,
    frontierEpoch,frontiers,visits,edges,distances};
  function steer(a,d,target){const turn=a>1.15?.11:a< -1.15?-.11:a*.09;
    const speed=abs(a)>.38?0:d<24?.12:d<48?.30:d<95?.50:.70;
    return {left_engine:speed-turn,right_engine:speed+turn,shoot_portal:0,target_label:target,navigation_mode:'track'};}
  const wander=()=>({left_engine:sensor.forward_distance<33?-.25:.15,
    right_engine:sensor.forward_distance<33?.85:.65,shoot_portal:0,navigation_mode:'wander'});
  const recover=()=>({left_engine:-.22,right_engine:.06,shoot_portal:0,navigation_mode:'manual'});
  const stop=()=>({left_engine:0,right_engine:0,shoot_portal:0,navigation_mode:'manual'});
  let desire;
  if(sensor.self.boxes_total>0){
    desire=next?steer(next.angle,next.distance,next.label):wander();
  }else{
    const placing=!!gun&&!sensor.self.own_portal_exists;
    const goal=locate(sights,phase);
    const nearGoal=goal?.distance < (gun==='blue'?86:85);
    const wallDistance=sensor.forward_distance;
    const wallCloseToGoal=goal && sensor.forward_object==='wall' &&
      wallDistance>36 && wallDistance<135 &&
      goal.distance**2 + wallDistance**2 -
        2*goal.distance*wallDistance*cos(goal.angle) < 110**2;
    if(placing&&nearGoal){
      desire={left_engine:-.075,right_engine:.075,navigation_mode:'manual',shoot_portal:
        wallCloseToGoal&&((old.step||0)%2===0)?1:0};
    }else if(!gun&&!active)desire=stop();
    else if(sensor.self.in_goal_zone&&!placing)desire=stop();
    else desire=next?steer(next.angle,next.distance,next.label):wander();
  }
  memory.debug={target:target||'-',mode:phase,near,goal:goals.join('|'),visible:sights.length};
  return {desire,memory};
}
