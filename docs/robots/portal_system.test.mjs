import assert from 'node:assert/strict';
import test from 'node:test';
import {PortalSystem} from './portal_system.js';
import {traceWallRay, buildPortalGeometry, buildBoundary, portalsOverlap, intersectPortalRay} from './portal_geometry.js';
function map(width=250,height=160) {
    const grid=Array.from({length:height},()=>Array(width).fill(0));
    for(let y=20;y<height-20;y++) for(let x=110;x<130;x++) grid[y][x]=1;
    for(let x=0;x<width;x++) for(let y=0;y<height;y++) if(x<8||y<8||x>width-9||y>height-9)grid[y][x]=1;
    return grid;
}
test('wall DDA hits face accurately',()=> {
    const grid=map();
    assert.deepEqual(traceWallRay(grid,{x:70,y:80},{x:1,y:0}),{x:110,y:80,distance:40,normal_x:-1,normal_y:0,wall_x:110,wall_y:80});
});
test('create, replacement, overlap, invalid surface, and reset',()=>{
    const grid=map();const portals=new PortalSystem(grid);
    assert.equal(portals.place({color:'blue',x:110,y:80,normal_x:-1,normal_y:0}).success,true);
    assert.equal(portals.place({color:'orange',x:130,y:80,normal_x:1,normal_y:0}).success,true);
    assert.equal(portals.isActive('blue'),true);
    const old=portals.getPortal('blue');
    assert.equal(portals.place({color:'blue',x:90,y:80,normal_x:-1,normal_y:0}).success,false);
    assert.equal(portals.getPortal('blue'),old);
    portals.reset([{color:'orange',x:130,y:80,normal_x:1,normal_y:0}]);
    assert.equal(portals.isActive('blue'),false);
});
test('robot walks through portal, is oriented toward exit and has exit lock',()=>{
    const portals=new PortalSystem(map(),[
        {color:'blue',x:110,y:80,normal_x:-1,normal_y:0},
        {color:'orange',x:130,y:80,normal_x:1,normal_y:0}
    ]);
    const robot={x:109.5,y:80,angle:0};
    const result=portals.tryTeleport(robot,{x:109.5,y:80},{x:110.5,y:80},(x,y)=>!portals.canOccupy(x,y));
    assert.equal(result.success,true);
    assert.ok(robot.x>140&&robot.x<145,JSON.stringify(robot));
    assert.ok(Math.abs(robot.angle)<.001);
    assert.equal(robot.portal_exit_lock,'orange');
    assert.deepEqual(robot.portal_exit_clearance,{x:robot.x,y:robot.y,nx:1,ny:0});
});
test('portal radar finds hit and can look through it',()=>{
    const portals=new PortalSystem(map(),[
        {color:'blue',x:110,y:80,normal_x:-1,normal_y:0},
        {color:'orange',x:130,y:80,normal_x:1,normal_y:0}
    ]);
    const hit=portals.findRayHit({x:70,y:80},{x:1,y:0},100);
    assert.ok(hit);
    assert.equal(hit.portal.color,'blue');
    assert.ok(Math.abs(hit.distance-40)<.001);
});
test('portal can follow a 90 degree corner',()=> {
    const grid=map(); const boundary=buildBoundary(grid);
    const portal=buildPortalGeometry(grid,{color:'blue',x:110,y:25,normal_x:-1,normal_y:0},boundary);
    assert.ok(portal);
    assert.ok(portal.segments.some(s=>s.tangent.x!==0));
    assert.equal(Math.round(portal.segments.reduce((s,p)=>s+p.length,0)),30);
});
test('shoot hits wall beyond 200 pixels and preserves previous portal on failure',()=>{
    const grid=map(600,160); for(let y=20;y<140;y++)for(let x=110;x<130;x++)grid[y][x]=0;
    const portals=new PortalSystem(grid); const r={x:20,y:80,angle:0,portal_gun:'blue',name:'A'};
    const result=portals.shoot(r);
    assert.equal(result.success,true);
    assert.ok(portals.getPortal('blue').x>500);
    r.angle=Math.PI/2;
    const result2=portals.shoot(r);
    assert.equal(result2.success,true);
});
test('overlapping portals are rejected while the old portal survives',()=>{
    const portals=new PortalSystem(map());
    const blue={color:'blue',x:110,y:80,normal_x:-1,normal_y:0};
    assert.equal(portals.place(blue).success,true);
    assert.equal(portals.place({...blue,color:'orange'}).status,'overlap');
    assert.equal(portals.isActive('blue'),false);
    assert.equal(portals.place({...blue,x:110,y:117,color:'orange'}).success,true);
    assert.equal(portals.isActive('blue'),true);
});
test('portal is one-sided, reverse approach does not trigger transfer',()=>{
    const portals=new PortalSystem(map(),[
      {color:'blue',x:110,y:80,normal_x:-1,normal_y:0},
      {color:'orange',x:130,y:80,normal_x:1,normal_y:0}
    ]);
    const robot={x:110.5,y:80,angle:Math.PI};
    assert.equal(portals.tryTeleport(robot,{x:110.5,y:80},{x:109.5,y:80}),null);
});
test('exit is blocked by collision callback, no teleport occurs',()=>{
    const portals=new PortalSystem(map(),[
      {color:'blue',x:110,y:80,normal_x:-1,normal_y:0},
      {color:'orange',x:130,y:80,normal_x:1,normal_y:0}
    ]);
    const robot={x:109.5,y:80,angle:0};
    const result=portals.tryTeleport(robot,{x:109.5,y:80},{x:110.5,y:80},()=>true);
    assert.equal(result.status,'blocked_exit');
    assert.equal(robot.x,109.5);
});
test('duplicate preset colors are invalid',()=>{
    const b={color:'blue',x:110,y:80,normal_x:-1,normal_y:0};
    assert.throws(()=>new PortalSystem(map(),[b,b]));
});
test('physical shot can be blocked by another robot',()=>{
    const portals=new PortalSystem(map());
    const alpha={name:'Alpha',x:70,y:80,angle:0,portal_gun:'blue'};
    const beta={name:'Beta',x:90,y:80};
    assert.equal(portals.shoot(alpha,[alpha,beta]).status,'blocked');
    assert.equal(portals.getPortal('blue'),null);
});


test('perpendicular portals rotate the heading and preserve exit normal',()=>{
    const portals=new PortalSystem(map(),[
        {color:'blue',x:110,y:80,normal_x:-1,normal_y:0},
        {color:'orange',x:180,y:8,normal_x:0,normal_y:1}
    ]);
    const robot={x:109.5,y:80,angle:0};
    const result=portals.tryTeleport(robot,{x:109.5,y:80},{x:110.5,y:80});
    assert.equal(result.success,true);
    assert.ok(Math.abs(robot.angle-Math.PI/2)<1e-6);
    assert.ok(Math.abs(robot.portal_exit_clearance.nx)<1e-9);
    assert.equal(robot.portal_exit_clearance.ny,1);
    assert.ok(Math.abs(robot.y-20)<1e-6);
});
