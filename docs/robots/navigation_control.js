/*
 * Reactive motor control for Logica-selected landmarks.
 *
 * Logica picks an objective, but its output arrives asynchronously.  A new
 * objective must not preempt one which is still being approached: alternating
 * targets on successive SQL results causes an otherwise correct steering
 * controller to rotate forever.  A per-robot arrival latch closes that gap.
 *
 * The controller has NO level names, global coordinates or hard-coded routes.
 */

const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));
const distanceForArrival = object => object === 'portal' ? 0 :
    object === 'box' ? 15 : object === 'zone' ? 12 : 9;

function missionKey(sensor) {
    const self = sensor?.self || {};
    const mission = sensor?.mission || {};
    return [self.carrying_box || '', self.boxes_delivered || 0,
        self.portal_cross_count || 0, !!self.own_portal_exists,
        !!self.paired_portal_exists, !!self.in_goal_zone,
        !!mission.portal_pair_active].join('|');
}

function findLandmark(sensor, label) {
    return sensor.landmarks.find(item => item.label === label);
}

function steerTo(target, desire) {
    const angle = target.angle;
    const distance = target.distance;
    if (!Number.isFinite(angle) || !Number.isFinite(distance)) {
        return {...desire, left_engine: 0, right_engine: 0};
    }
    // Sensor angles are negated relative to the screen: positive means turn
    // counterclockwise in the command convention (left_engine decreases).
    const turn = clamp(angle * 0.75, -0.70, 0.70);
    const alignment = Math.abs(angle);
    const speed = alignment > 0.42 ? 0 :
        alignment > 0.18 ? 0.22 :
        distance < 24 ? 0.24 :
        distance < 46 ? 0.38 :
        distance < 90 ? 0.61 : 0.76;
    return {...desire,
        left_engine: clamp(speed - turn, -1, 1),
        right_engine: clamp(speed + turn, -1, 1)};
}

/**
 * Translate a declarative target into commands using current frame sensors.
 * `robot` is optional for backwards compatibility with callers of the old
 * stateless helper. With robot supplied, a waypoint is committed until
 * physically arrived or demonstrably inaccessible.
 */
export function trackLandmark(desire, sensor, robot = null) {
    if (robot?.portal_exit_clearance) {
        const exit=robot.portal_exit_clearance;
        const outward=(robot.x-exit.x)*exit.nx+(robot.y-exit.y)*exit.ny;
        exit.frames=(exit.frames || 0)+1;
        if (outward < 10 && exit.frames <= 120) {
            // Leave the exit face by only 10 physical pixels, then use the
            // latest observed bearing. We must NOT travel for a fixed number
            // of asynchronous SQL decisions: that overshoots the next beacon.
            const heading=Math.atan2(exit.ny,exit.nx);
            const relative=Math.atan2(Math.sin(heading-robot.angle),
                Math.cos(heading-robot.angle));
            return steerTo({angle:-relative,distance:46},desire);
        }
        robot.portal_exit_clearance=null;
    }
    // The SQL query may have started BEFORE the crossing. Its waypoint and
    // turn were computed for the old side; never apply them on the new side.
    if (robot && Number.isFinite(robot.lastDesirePortalCrossCount) &&
        robot.lastDesirePortalCrossCount !== (sensor?.self?.portal_cross_count || 0)) {
        robot.navigation=null;
        return {...desire,left_engine:0,right_engine:0};
    }
    if (robot?.navigationBlocked?.frames > 0) {
        robot.navigationBlocked.frames--;
    } else if (robot) {
        robot.navigationBlocked = null;
    }
    let requested = desire?.target_label;
    if (!Array.isArray(sensor?.landmarks)) return desire;
    // High-level SQL may temporarily have no route candidate ("wander")
    // even though the previously committed waypoint is still reachable.
    // Treating this transient null as a cancel instruction was resetting the
    // latch, producing the characteristic back-and-forth between beacons.
    if ((!requested || typeof requested !== 'string') &&
        desire?.navigation_mode === 'wander' && robot?.navigation &&
        !robot.navigation.arrived &&
        findLandmark(sensor, robot.navigation.label) &&
        robot.navigation.label !== robot.navigationBlocked?.label) {
        requested = robot.navigation.label;
    }
    if (typeof requested !== 'string' || !requested) {
        if (robot) robot.navigation = null;
        return desire;
    }

    let target = findLandmark(sensor, requested);
    if (!robot) {
        if (!target) return {...desire, left_engine: 0, right_engine: 0};
        if (target.distance <= distanceForArrival(target.object)) {
            return {...desire, left_engine: 0, right_engine: 0};
        }
        return steerTo(target, desire);
    }

    const mission = missionKey(sensor);
    let nav = robot.navigation;
    if (!nav || nav.mission !== mission) {
        // A new mission (for example after picking up cargo or a portal
        // crossing) invalidates both the lock and any blocked landmark.
        robot.navigationBlocked = null;
        nav = {label: requested, mission, arrived: false, missing: 0,
            stuckFrames: 0, lastDistance: NaN, frames: 0};
        robot.navigation = nav;
    }

    // Stay with the current physical waypoint even if the asynchronous SQL
    // planner vacillates between other visible anchors. A newly requested
    // waypoint is admitted only after this one has actually been reached.
    if (nav.arrived && requested !== nav.label &&
        requested !== robot.navigationBlocked?.label) {
        nav.label = requested;
        nav.arrived = false;
        nav.missing = 0;
        nav.stuckFrames = 0;
        nav.lastDistance = NaN;
        nav.frames = 0;
    }
    target = findLandmark(sensor, nav.label);

    if (!target) {
        nav.missing++;
        // After 15 unobservable frames, the previous target is no longer a
        // safe steering command. Permit a fresh *visible* planner candidate.
        const replacement = findLandmark(sensor, requested);
        if (nav.missing > 15 && replacement && requested !== nav.label) {
            nav.label = requested;
            nav.missing = 0;
            nav.arrived = false;
            nav.stuckFrames = 0;
            nav.frames = 0;
            target = replacement;
        }
        if (!target) return {...desire, left_engine: 0, right_engine: 0};
    }
    nav.missing = 0;

    if (target.distance <= distanceForArrival(target.object)) {
        nav.arrived = true;
        nav.stuckFrames = 0;
        return {...desire, left_engine: 0, right_engine: 0};
    }
    if (nav.arrived) {
        // A stale SQL result cannot pull the robot back to a completed marker.
        return {...desire, left_engine: 0, right_engine: 0};
    }

    nav.frames++;
    // Detect physical non-progress rather than counting SQL calls. This is
    // independent of DuckDB latency, unlike the memory.stall heuristic.
    if (nav.frames % 40 === 0) {
        if (Number.isFinite(nav.lastDistance) &&
            target.distance > nav.lastDistance - 0.8 && target.distance > 25) {
            nav.stuckFrames += 40;
        } else {
            nav.stuckFrames = 0;
        }
        nav.lastDistance = target.distance;
    }
    if (nav.stuckFrames >= 160) {
        // Report genuine lack of progress to Logica on the next sensor tick.
        // An inaccessible target must be removed from candidates; blindly
        // turning harder or endlessly continuing is not a recovery strategy.
        robot.navigationBlocked = {label: nav.label, frames: 360};
        nav.arrived = true; // Wait for a new, different planner choice.
        return {...desire, left_engine: 0, right_engine: 0};
    }
    return steerTo(target, desire);
}
