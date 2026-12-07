import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PortalSystem} from './portal_system.js';
import {simulate} from './reference_simulation.mjs';
function load(num){
    const d=JSON.parse(fs.readFileSync(new URL(`./Level${num}.json`,import.meta.url)));
    const grid=Array.from({length:d.height},(_,y)=>Uint8Array.from(d.walls.slice(y*d.width,(y+1)*d.width),Number));
    return {d,grid,portals:new PortalSystem(grid,d.portals)};
}
function part(grid,x,y){
    const w=grid[0].length,h=grid.length;
    const seen=new Uint8Array(w*h);
    const q=new Int32Array(w*h);
    let head=0,tail=0;
    const id=y*w+x;
    seen[id]=1;q[tail++]=id;
    while(head<tail){
        const v=q[head++],px=v%w,py=Math.floor(v/w);
        for(const [xx,yy] of [[px-1,py],[px+1,py],[px,py-1],[px,py+1]]){
            if(xx<0||yy<0||xx>=w||yy>=h||grid[yy][xx])continue;
            const n=yy*w+xx;
            if(!seen[n]){seen[n]=1;q[tail++]=n;}
        }
    }
    return seen;
}
function reachable(seen,w,p){return seen[Math.floor(p.y)*w+Math.floor(p.x)]===1;}

test('Level 14: no normal route to depot, valid two presets, 3 cargo boxes and no guns',()=>{
    const {d,grid,portals}=load(14);
    const seen=part(grid,Math.floor(d.robots[0].x),Math.floor(d.robots[0].y));
    assert.equal(reachable(seen,d.width,d.areas[0]),false);
    assert.equal(d.beacons.filter(b=>b.is_box).length,3);
    assert.ok(d.beacons.filter(b=>b.navigation_marker).length>=50);
    assert.equal(d.robots[0].portal_gun,'');
    assert.equal(portals.isActive('blue'),true);
    assert.ok(d.width>=1000 && d.height>=700);
});

test('Level 15: Alpha and Gamma cannot reach assembly without portals',()=>{
    const {d,grid,portals}=load(15);
    assert.equal(portals.getPortals().length,0);
    assert.deepEqual(d.robots.map(r=>r.portal_gun),['blue','orange','']);
    const goal=d.areas[0];
    for(const r of [d.robots[0],d.robots[2]]){
        const seen=part(grid,Math.floor(r.x),Math.floor(r.y));
        assert.equal(reachable(seen,d.width,goal),false);
    }
    assert.equal(d.areas[0].victory_robots.length,3);
    assert.ok(d.width>=1200 && d.height>=800);
    assert.ok(!d.beacons.some(b=>['BlueLaunch','OrangeLaunch','GammaStandby'].includes(b.name)));
});

test('Level 14: reference policy dynamically delivers all boxes through portals',()=>{
    const result=simulate(14,null,90000,false,20);
    assert.equal(result.win,true,JSON.stringify(result));
    assert.ok(result.robots[0].teleports>=5);
    assert.ok(result.cargo.every(b=>b.state==='delivered'));
});

test('Level 14: reference policy tolerates changed initial positions and headings',()=>{
    const starts=[
        {x:480,y:367,angle:2.4},
        {x:110,y:612,angle:-1.3},
        {x:320,y:326,angle:3.0},
        {x:524,y:669,angle:0.7},
        {x:670,y:350,angle:2.0} // even starts in the opposite sector
    ];
    for(const r of starts){
        const out=simulate(14,[r],100000,false,20);
        assert.equal(out.win,true,`Initial state ${JSON.stringify(r)}: ${JSON.stringify(out)}`);
    }
});

test('Level 15: reference policy places both portals and brings all robots to the finish',()=>{
    const out=simulate(15,null,110000,false,20);
    assert.equal(out.win,true,JSON.stringify(out));
    assert.ok(out.portals.includes('blue') && out.portals.includes('orange'));
    assert.ok(out.robots.find(r=>r.name==='Alpha').teleports>=1);
    assert.ok(out.robots.find(r=>r.name==='Gamma').teleports>=1);
    assert.equal(out.robots.find(r=>r.name==='Alpha').shot,'placed');
    assert.equal(out.robots.find(r=>r.name==='Beta').shot,'placed');
    const d=JSON.parse(fs.readFileSync(new URL('./Level15.json',import.meta.url)));
    const blue=out.portalPositions.find(p=>p.color==='blue');
    const orange=out.portalPositions.find(p=>p.color==='orange');
    const gamma=d.robots.find(r=>r.name==='Gamma');
    const finish=d.areas.find(z=>z.name==='Finish');
    assert.ok(Math.hypot(blue.x-gamma.x,blue.y-gamma.y)<115,
      'Blue portal must be placed near the *robot*, not at a scripted launch beacon');
    assert.ok(Math.hypot(orange.x-finish.x,orange.y-finish.y)<115,
      'Orange portal must be placed near the actual finish zone');
});

test('Level 15: coordinated policy tolerates rotated and relocated robots',()=>{
    const scenarios=[
        [{x:513,y:96,angle:2.0},{x:978,y:113,angle:3.0},{x:145,y:600,angle:0.2}],
        [{x:112,y:590,angle:3.1},{x:1250,y:743,angle:-1.0},{x:302,y:115,angle:1.1}],
        [{x:320,y:400,angle:.1},{x:1050,y:390,angle:1.0},{x:500,y:690,angle:2.1}]
    ];
    for(const p of scenarios){
        const out=simulate(15,p,110000,false,20);
        assert.equal(out.win,true,`Initial state ${JSON.stringify(p)}: ${JSON.stringify(out)}`);
    }
});

// Regression: asynchronous SQL may need dozens of animation frames to return.
// Motion controllers must remain stable rather than oscillating indefinitely.
test('both reference policies survive 20 and 50 frames between decisions',()=>{
    for (const frames of [20, 50]) {
        for (const level of [14, 15]) {
            const out=simulate(level,null,120000,false,frames);
            assert.equal(out.win,true,`Level ${level} interval ${frames}: ${JSON.stringify(out)}`);
        }
    }
});
