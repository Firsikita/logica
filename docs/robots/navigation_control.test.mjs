import test from 'node:test';
import assert from 'node:assert/strict';
import {trackLandmark} from './navigation_control.js';

function move(robot, motors) {
    const vl = motors.right_engine;
    const vr = motors.left_engine;
    const speed = (vl + vr) / 2;
    robot.angle += (vr - vl) / 20;
    robot.x += speed * Math.cos(robot.angle);
    robot.y += speed * Math.sin(robot.angle);
}

function visible(robot, target) {
    const absolute = Math.atan2(target.y-robot.y,target.x-robot.x);
    const relative = Math.atan2(Math.sin(absolute-robot.angle),Math.cos(absolute-robot.angle));
    return {landmarks:[{label:'N000',object:'beacon',
        angle:-relative,distance:Math.hypot(target.x-robot.x,target.y-robot.y)}]};
}

test('same SQL desire can reach waypoint for any initial heading without a new query',()=>{
    const target={x:65,y:73};
    const command={target_label:'N000',left_engine:0,right_engine:0};
    for(let a=-3.1;a<3.1;a+=0.4){
        const robot={x:100,y:110,angle:a};
        let arrived=false;
        for(let frame=0;frame<500;frame++){
            const sensors=visible(robot,target);
            move(robot,trackLandmark(command,sensors));
            if(Math.hypot(robot.x-target.x,robot.y-target.y)<=9){arrived=true;break;}
        }
        assert.ok(arrived,`Heading ${a} never reached target`);
    }
});

test('controller stops at the reached beacon, but not at a portal',()=>{
    const original={target_label:'A',left_engine:-1,right_engine:1};
    const stationary=trackLandmark(original,{landmarks:[{label:'A',object:'beacon',distance:6,angle:0}]});
    assert.equal(stationary.left_engine,0);assert.equal(stationary.right_engine,0);
    const through=trackLandmark(original,{landmarks:[{label:'A',object:'portal',distance:6,angle:0}]});
    assert.ok(through.left_engine>0);assert.ok(through.right_engine>0);
});

test('controller preserves old programs and prevents blind stale-target rotation',()=>{
    const prior={left_engine:0.2,right_engine:0.3};
    assert.equal(trackLandmark(prior,{}),prior);
    const stale=trackLandmark({...prior,target_label:'Missing'},{landmarks:[]});
    assert.equal(stale.left_engine,0);assert.equal(stale.right_engine,0);
});

test('asynchronous planner flip-flop cannot reverse a committed waypoint', () => {
    const robot = {x:100,y:110,angle:0};
    const first={label:'N000',x:65,y:73};
    const distraction={label:'N001',x:148,y:70};
    let reached=false;
    let changes=0;
    let previously='';
    for(let frame=0;frame<500;frame++) {
        const lms=[first,distraction].map(t=>{
            const absolute=Math.atan2(t.y-robot.y,t.x-robot.x);
            const relative=Math.atan2(Math.sin(absolute-robot.angle),Math.cos(absolute-robot.angle));
            return {label:t.label,object:'beacon',angle:-relative,
                distance:Math.hypot(t.x-robot.x,t.y-robot.y)};
        });
        // The planner changes its mind every 4 frames. This was precisely
        // the condition that made the original levels rotate indefinitely.
        const requested=frame%8<4?'N000':'N001';
        const command={target_label:requested,left_engine:0,right_engine:0};
        const steer=trackLandmark(command,{landmarks:lms},robot);
        if(robot.navigation?.label!==previously){changes++;previously=robot.navigation?.label;}
        move(robot,steer);
        if(Math.hypot(robot.x-first.x,robot.y-first.y)<9){reached=true;break;}
    }
    assert.ok(reached,'Robot failed to reach the first committed waypoint');
    assert.equal(changes,1,'The controller accepted a competing target mid-flight');
});

test('a completed waypoint permits an actual replanning decision', () => {
    const robot={x:0,y:0,angle:0};
    const sensor={landmarks:[
        {label:'A',object:'beacon',distance:7,angle:0},
        {label:'B',object:'beacon',distance:45,angle:0}]};
    const initial=trackLandmark({target_label:'A'},sensor,robot);
    assert.equal(initial.left_engine,0);
    assert.equal(robot.navigation.arrived,true);
    const next=trackLandmark({target_label:'B'},sensor,robot);
    assert.equal(robot.navigation.label,'B');
    assert.ok(next.left_engine>0);
});

test('changing mission phase clears a stale target lock', () => {
    const robot={};
    const sensor={landmarks:[{label:'N000',object:'beacon',distance:50,angle:0},
        {label:'Depot',object:'zone',distance:120,angle:0}],
        self:{carrying_box:'',boxes_delivered:0}};
    trackLandmark({target_label:'N000'},sensor,robot);
    sensor.self.carrying_box='BoxA';
    trackLandmark({target_label:'Depot'},sensor,robot);
    assert.equal(robot.navigation.label,'Depot');
});

test('a temporary missing planner candidate does not cancel a visible committed waypoint',()=>{
    const robot={};
    const sensor={landmarks:[{label:'N000',object:'beacon',distance:60,angle:0}]};
    trackLandmark({target_label:'N000',navigation_mode:'track'},sensor,robot);
    const out=trackLandmark({left_engine:0.15,right_engine:0.65,navigation_mode:'wander'},sensor,robot);
    assert.equal(robot.navigation.label,'N000');
    assert.ok(out.left_engine>0&&out.right_engine>0);
    assert.equal(out.left_engine,out.right_engine);
});

test('the controller rejects a target when it physically cannot make progress',()=>{
    const robot={};
    const sensor={landmarks:[{label:'Blocked',object:'beacon',distance:35,angle:0}]};
    const cmd={target_label:'Blocked',navigation_mode:'track',left_engine:0,right_engine:0};
    for(let f=0;f<290;f++)trackLandmark(cmd,sensor,robot);
    assert.equal(robot.navigationBlocked?.label,'Blocked');
    const out=trackLandmark(cmd,sensor,robot);
    assert.equal(out.left_engine,0);
    assert.equal(out.right_engine,0);
});


test('exit clearance uses physical distance, not delayed SQL decisions',()=>{
    const robot={x:142,y:80,angle:0,lastDesirePortalCrossCount:0,
        portal_exit_clearance:{x:142,y:80,nx:1,ny:0}};
    const old={target_label:'BlueGate',navigation_mode:'track',left_engine:0,right_engine:0};
    const sensor={self:{portal_cross_count:1},landmarks:[
        {label:'BlueGate',object:'portal',distance:50,angle:0}]};
    let clearanceFrames=0;
    for(let frame=0;frame<200;frame++) {
        const cmd=trackLandmark(old,sensor,robot);
        move(robot,cmd);
        if(robot.portal_exit_clearance)clearanceFrames++;
    }
    assert.ok(clearanceFrames>=10 && clearanceFrames<=70,`Clearance took ${clearanceFrames} frames`);
    assert.ok(robot.x>=152&&robot.x<155,`Moved too far with stale SQL: ${robot.x}`);
    assert.equal(robot.navigation,null);
    // Once SQL sees the new crossing, replan from the new position and heading.
    robot.lastDesirePortalCrossCount=1;
    const next={label:'Next',x:175,y:103};
    let initial=Math.hypot(next.x-robot.x,next.y-robot.y);
    for(let i=0;i<180;i++) {
        const absolute=Math.atan2(next.y-robot.y,next.x-robot.x);
        const relative=Math.atan2(Math.sin(absolute-robot.angle),Math.cos(absolute-robot.angle));
        const current={landmarks:[{label:'Next',object:'beacon',
            angle:-relative,distance:Math.hypot(next.x-robot.x,next.y-robot.y)}],
            self:{portal_cross_count:1}};
        move(robot,trackLandmark({target_label:'Next',navigation_mode:'track'},current,robot));
        if(Math.hypot(next.x-robot.x,next.y-robot.y)<9) break;
    }
    assert.ok(Math.hypot(next.x-robot.x,next.y-robot.y)<9,'Turn to next beacon failed');
    assert.ok(initial>10);
});

test('rotated portal exit uses its outward normal for a short clearance',()=>{
    const robot={x:180,y:20,angle:Math.PI/2+0.6,
        portal_exit_clearance:{x:180,y:20,nx:0,ny:1}};
    for(let i=0;i<120&&robot.portal_exit_clearance;i++) {
        move(robot,trackLandmark({navigation_mode:'manual',left_engine:0,right_engine:0},
            {self:{portal_cross_count:1},landmarks:[]},robot));
    }
    assert.equal(robot.portal_exit_clearance,null);
    assert.ok(robot.y>=30);
    assert.ok(Math.abs(robot.x-180)<6,'Exit steering drifted laterally');
});


test('blocked exit clearance times out rather than trapping a robot forever',()=>{
    const robot={x:100,y:100,angle:0,
        portal_exit_clearance:{x:100,y:100,nx:0,ny:1}};
    for(let i=0;i<122;i++)trackLandmark({target_label:'N000'},
        {landmarks:[],self:{portal_cross_count:1}},robot);
    assert.equal(robot.portal_exit_clearance,null);
});
