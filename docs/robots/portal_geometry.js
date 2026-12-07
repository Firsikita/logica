/* Geometry for wall-mounted portals. No DOM or simulator dependencies. */
export const PORTAL_WIDTH = 30;
const EPS = 1e-7;
const key = p => `${p.x},${p.y}`;
const length = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const dot = (a, b) => a.x * b.x + a.y * b.y;
const subtract = (a, b) => ({x: a.x - b.x, y: a.y - b.y});
const add = (a, b, scalar = 1) => ({x: a.x + b.x * scalar, y: a.y + b.y * scalar});
const isWall = (grid, x, y) => y >= 0 && x >= 0 && y < grid.length && x < grid[0].length && grid[y][x] === 1;
export const isFree = (grid, x, y) => Number.isFinite(x) && Number.isFinite(y) && y >= 0 && x >= 0 && y < grid.length && x < grid[0].length && !isWall(grid, Math.floor(x), Math.floor(y));

// Directed boundary edges have solid wall to their left, free space to their right.
// This creates a consistent outside normal even when the surface turns a corner.
export function buildBoundary(grid) {
    const edges = [], starts = new Map(), ends = new Map();
    function edge(a, b, cellX, cellY, nx, ny) {
        const e = {a, b, cellX, cellY, nx, ny, dx: b.x-a.x, dy: b.y-a.y, index: edges.length};
        edges.push(e);
        for (const [map, point] of [[starts, a], [ends, b]]) {
            const k = key(point);
            if (!map.has(k)) map.set(k, []);
            map.get(k).push(e);
        }
    }
    for (let y = 0; y < grid.length; ++y) for (let x = 0; x < grid[0].length; ++x) {
        if (grid[y][x] !== 1) continue;
        if (isFree(grid, x + .5, y - .5)) edge({x:x+1,y}, {x,y}, x,y, 0,-1);
        if (isFree(grid, x + .5, y + 1.5)) edge({x,y:y+1}, {x:x+1,y:y+1}, x,y, 0,1);
        if (isFree(grid, x - .5, y + .5)) edge({x,y}, {x,y:y+1}, x,y, -1,0);
        if (isFree(grid, x + 1.5, y + .5)) edge({x:x+1,y:y+1}, {x:x+1,y}, x,y, 1,0);
    }
    return {edges, starts, ends};
}

/** Grid DDA raycast: returns exact exposed face, not just a wall distance. */
export function traceWallRay(grid, origin, direction) {
    const dx = direction.x, dy = direction.y;
    if (!Number.isFinite(origin.x + origin.y + dx + dy) || !Math.hypot(dx,dy)) return null;
    let x = Math.floor(origin.x), y = Math.floor(origin.y);
    if (!isFree(grid, origin.x, origin.y)) return null;
    const sx = Math.sign(dx), sy = Math.sign(dy);
    let tx = dx ? ((sx > 0 ? x+1 : x) - origin.x) / dx : Infinity;
    let ty = dy ? ((sy > 0 ? y+1 : y) - origin.y) / dy : Infinity;
    const stepX = dx ? Math.abs(1/dx) : Infinity;
    const stepY = dy ? Math.abs(1/dy) : Infinity;
    const limit = grid.length + grid[0].length + 5;
    for (let i = 0; i < limit; i++) {
        let t, nx = 0, ny = 0;
        if (tx <= ty) {
            t = tx; tx += stepX; x += sx; nx = -sx;
        } else {
            t = ty; ty += stepY; y += sy; ny = -sy;
        }
        if (x < 0 || y < 0 || y >= grid.length || x >= grid[0].length) return null;
        if (grid[y][x] === 1) return {x:origin.x+dx*t, y:origin.y+dy*t, distance:t, normal_x:nx, normal_y:ny, wall_x:x, wall_y:y};
    }
    return null;
}

function chooseNext(edge, at, forward, boundary) {
    const choices = (forward ? boundary.starts : boundary.ends).get(key(at)) || [];
    // Prefer the straight continuation. A crossing of unrelated diagonal walls
    // must never arbitrarily weld the two contours together.
    const valid = choices.filter(e => e !== edge);
    if (!valid.length) return null;
    const previous = {x:edge.dx, y:edge.dy};
    valid.sort((a,b) => dot(previous,b) - dot(previous,a));
    if (valid.length > 1 && Math.abs(dot(previous,valid[0])-dot(previous,valid[1])) < EPS) return null;
    return valid[0];
}

function walkHalf(boundary, firstEdge, center, distance, forward) {
    const points = [], visited = new Set();
    let p = center, e = firstEdge, remaining = distance;
    for (let steps = 0; steps < distance * 4 + 12; steps++) {
        const end = forward ? e.b : e.a;
        const available = length(p,end);
        if (available > EPS) {
            const take = Math.min(available, remaining);
            p = add(p, subtract(end,p), take/available);
            points.push(p);
            remaining -= take;
            if (remaining < EPS) return points;
        }
        const next = chooseNext(e,end,forward,boundary);
        if (!next || visited.has(next.index) || next === firstEdge) return null;
        visited.add(e.index);
        e = next;
    }
    return null;
}

export function buildPortalGeometry(grid, placement, boundary = buildBoundary(grid)) {
    if (!placement || !Number.isFinite(placement.x) || !Number.isFinite(placement.y)) return null;
    const width = placement.width ?? PORTAL_WIDTH;
    if (width !== PORTAL_WIDTH || !['blue','orange'].includes(placement.color)) return null;
    // Snap to the relevant exposed face; angle selects a face at a grid corner.
    let best = null;
    for (const e of boundary.edges) {
        if (placement.normal_x !== undefined && (e.nx !== placement.normal_x || e.ny !== placement.normal_y)) continue;
        const cx = Math.max(Math.min(placement.x,Math.max(e.a.x,e.b.x)),Math.min(e.a.x,e.b.x));
        const cy = Math.max(Math.min(placement.y,Math.max(e.a.y,e.b.y)),Math.min(e.a.y,e.b.y));
        const dist = Math.hypot(cx-placement.x, cy-placement.y);
        if (dist < .55 && (!best || dist < best.dist)) best = {e, dist, center:{x:cx,y:cy}};
    }
    if (!best) return null;
    const before = walkHalf(boundary,best.e,best.center,width/2,false);
    const after = walkHalf(boundary,best.e,best.center,width/2,true);
    if (!before || !after) return null;
    const points = [...before.slice().reverse(),best.center,...after];
    const segments = [];
    let s = 0;
    for (let i=1;i<points.length;i++) {
        const a = points[i-1], b = points[i], len=length(a,b);
        if (len<EPS) continue;
        const tangent={x:(b.x-a.x)/len,y:(b.y-a.y)/len};
        // Outward normal (free space) is on the right of a directed contour.
        const normal={x:-tangent.y,y:tangent.x};
        segments.push({a,b,length:len,start:s,end:s+len,tangent,normal});
        s+=len;
    }
    if (Math.abs(s-width)>1e-4) return null;
    return {...placement,x:best.center.x,y:best.center.y,normal_x:best.e.nx,normal_y:best.e.ny,width,points,segments};
}

export function pointAtPortal(portal, arc) {
    const s=Math.max(0,Math.min(portal.width,arc));
    const part=portal.segments.find(q=>s <= q.end+EPS) || portal.segments.at(-1);
    if (!part) return null;
    const t=Math.max(0,Math.min(1,(s-part.start)/part.length));
    return {...add(part.a,subtract(part.b,part.a),t),normal:part.normal,tangent:part.tangent};
}

function intersectSegments(a,b,c,d) {
    const r=subtract(b,a), s=subtract(d,c);
    const denom=r.x*s.y-r.y*s.x;
    if (Math.abs(denom)<EPS) return null;
    const q=subtract(c,a);
    const t=(q.x*s.y-q.y*s.x)/denom;
    const u=(q.x*r.y-q.y*r.x)/denom;
    if (t < -EPS || t > 1+EPS || u < -EPS || u > 1+EPS) return null;
    return {t:Math.max(0,t),u:Math.max(0,Math.min(1,u)),point:add(a,r,t)};
}

export function intersectPortalMotion(start,end,portal,margin=0) {
    let found=null;
    const motion=subtract(end,start);
    for (const seg of portal.segments) {
        if (dot(motion,seg.normal) >= -EPS) continue; // front-facing entry only
        const crossing=intersectSegments(start,end,seg.a,seg.b);
        if (!crossing) continue;
        const arc=seg.start+crossing.u*seg.length;
        if (arc < margin-EPS || arc > portal.width-margin+EPS) continue;
        if (!found || crossing.t<found.t) found={...crossing,arc,normal:seg.normal,tangent:seg.tangent};
    }
    return found;
}

export function intersectPortalRay(origin,direction,maxDist,portal) {
    const end=add(origin,direction,maxDist);
    const hit=intersectPortalMotion(origin,end,portal,0);
    return hit ? {...hit,distance:hit.t*maxDist} : null;
}

export function transformDirection(direction,entryNormal,entryTangent,exitNormal,exitTangent) {
    const inNormal=dot(direction,entryNormal), inTangent=dot(direction,entryTangent);
    return add(add({x:0,y:0},exitNormal,-inNormal),exitTangent,-inTangent);
}

export function transformThroughPortal(entry,exit,hit,direction,offset=12) {
    const out=pointAtPortal(exit,exit.width-hit.arc);
    const newDirection=transformDirection(direction,hit.normal,hit.tangent,out.normal,out.tangent);
    return {x:out.x+out.normal.x*offset,y:out.y+out.normal.y*offset,
        angle:Math.atan2(newDirection.y,newDirection.x),direction:newDirection,normal:out.normal};
}

function pointSegmentDistance(p,a,b) {
    const v=subtract(b,a), d=dot(v,v);
    const t=d ? Math.max(0,Math.min(1,dot(subtract(p,a),v)/d)) : 0;
    return length(p,add(a,v,t));
}
export function portalsOverlap(a,b) {
    if (!a || !b) return false;
    for (const s of a.segments) for (const t of b.segments) {
        if (intersectSegments(s.a,s.b,t.a,t.b)) return true;
        if ([s.a,s.b].some(p=>pointSegmentDistance(p,t.a,t.b)<3) ||
            [t.a,t.b].some(p=>pointSegmentDistance(p,s.a,s.b)<3)) return true;
    }
    return false;
}
