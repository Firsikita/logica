import {PORTAL_WIDTH, buildBoundary, buildPortalGeometry, traceWallRay,
    intersectPortalMotion, intersectPortalRay, transformThroughPortal,
    portalsOverlap, isFree} from './portal_geometry.js';

export const PORTAL_COLORS = {blue:'#38bdf8',orange:'#fb923c'};
const OTHER={blue:'orange',orange:'blue'};

export class PortalSystem {
    constructor(grid,initialPortals=[]) {
        this.grid=grid;
        this.boundary=buildBoundary(grid);
        this.portals={blue:null,orange:null};
        this.reset(initialPortals);
    }
    reset(initialPortals=[]) {
        if (!Array.isArray(initialPortals) || initialPortals.length>2 ||
            new Set(initialPortals.map(p=>p?.color)).size!==initialPortals.length)
            throw new Error('A level supports only one preset portal of each color.');
        this.portals={blue:null,orange:null};
        for (const source of initialPortals) {
            const result=this.place(source);
            if (!result.success) throw new Error(`Invalid preset portal ${source.color}: ${result.status}`);
        }
    }
    getPortal(color) {return this.portals[color] || null;}
    getPairedPortal(color) {return this.portals[OTHER[color]] || null;}
    isActive(color) {return !!(this.getPortal(color) && this.getPairedPortal(color));}
    getPortals() {return Object.values(this.portals).filter(Boolean);}
    place(source) {
        if (!source || !OTHER[source.color]) return {success:false,status:'invalid_color'};
        const candidate=buildPortalGeometry(this.grid,{...source,width:PORTAL_WIDTH},this.boundary);
        if (!candidate) return {success:false,status:'invalid_surface'};
        if (portalsOverlap(candidate,this.getPairedPortal(source.color))) return {success:false,status:'overlap'};
        this.portals[source.color]=candidate;
        return {success:true,status:'placed',portal:candidate};
    }
    shoot(robot,obstacles=[]) {
        const color=robot.portal_gun;
        if (!OTHER[color]) return {success:false,status:'no_gun'};
        const direction={x:Math.cos(robot.angle),y:Math.sin(robot.angle)};
        const wall=traceWallRay(this.grid,{x:robot.x,y:robot.y},direction);
        if (!wall) return {success:false,status:'no_wall'};
        // A ray stops at a blocking robot, beacon or solid area before reaching the wall.
        for (const obj of obstacles) {
            if (obj === robot || obj.name===robot.name) continue;
            if (obj.body_type==='area' && (!obj.impenetrable || !obj.is_active)) continue;
            if (obj.body_type==='beacon' && obj.navigation_marker === true) continue;
            if (obj.body_type==='beacon' && obj.is_box && obj.box_state!=='ground') continue;
            const radius=obj.body_type==='area'?obj.radius:obj.body_type==='beacon'?8:9;
            const dx=obj.x-robot.x,dy=obj.y-robot.y;
            const proj=dx*direction.x+dy*direction.y;
            const distanceSq=dx*dx+dy*dy-proj*proj;
            if (proj>=0 && proj<wall.distance && distanceSq<radius*radius &&
                proj-Math.sqrt(radius*radius-distanceSq)<wall.distance-1e-4)
                return {success:false,status:'blocked'};
        }
        return this.place({color,x:wall.x,y:wall.y,normal_x:wall.normal_x,normal_y:wall.normal_y});
    }
    findRayHit(origin,direction,maxDist) {
        let best=null;
        for (const portal of this.getPortals()) {
            const hit=intersectPortalRay(origin,direction,maxDist,portal);
            if (hit && (!best || hit.distance<best.distance)) best={...hit,portal};
        }
        return best;
    }
    // `collides` validates the entire robot/cargo footprint at the exit.
    tryTeleport(entity,start,end,collides=()=>false) {
        if (!this.isActive('blue')) return null;
        if (entity.portal_exit_lock) {
            const locked=this.getPortal(entity.portal_exit_lock);
            if (locked && locked.segments.some(s=>{
                const normal=s.normal;
                const along=(end.x-s.a.x)*s.tangent.x+(end.y-s.a.y)*s.tangent.y;
                const away=(end.x-s.a.x)*normal.x+(end.y-s.a.y)*normal.y;
                return along>=-12 && along<=s.length+12 && away>=-2 && away<19;
            })) return null;
            entity.portal_exit_lock=null;
        }
        let best=null;
        for (const portal of this.getPortals()) {
            const hit=intersectPortalMotion(start,end,portal,6);
            if (hit && (!best || hit.t<best.hit.t)) best={portal,hit};
        }
        if (!best) return null;
        const exit=this.getPairedPortal(best.portal.color);
        const direction={x:Math.cos(entity.angle),y:Math.sin(entity.angle)};
        const transformed=transformThroughPortal(best.portal,exit,best.hit,direction,12);
        if (collides(transformed.x,transformed.y,entity,transformed.angle)) return {success:false,status:'blocked_exit'};
        entity.x=transformed.x;
        entity.y=transformed.y;
        entity.angle=(transformed.angle+Math.PI*2)%(Math.PI*2);
        entity.portal_exit_lock=exit.color;
        // Physical, frame-based clearance. Unlike a SQL-decision counter this
        // remains a fixed distance even when Logica evaluation is slow.
        entity.portal_exit_clearance={x:transformed.x,y:transformed.y,
            nx:transformed.normal.x,ny:transformed.normal.y};
        return {success:true,status:'teleported',entry:best.portal.color,exit:exit.color};
    }
    canOccupy(x,y,radius=7) {
        if (!isFree(this.grid,x,y)) return false;
        for (let i=0;i<8;i++) {
            const a=i*Math.PI/4;
            if (!isFree(this.grid,x+radius*Math.cos(a),y+radius*Math.sin(a))) return false;
        }
        return true;
    }
}
