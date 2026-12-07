/*
 * Cargo mechanics for optional box beacons. Ordinary beacons and victory areas
 * are intentionally unaffected. The functions do not depend on the DOM, so
 * both the simulator and automated tests can use them.
 */
export const BOX_PICKUP_RADIUS = 19;
const BOX_REPICK_DISTANCE = 30;

export function getCargoBoxes(bodies) {
    return bodies.filter(body => body.body_type === 'beacon' && body.is_box === true);
}

export function getCargoProgress(bodies) {
    const boxes = getCargoBoxes(bodies);
    return {
        total: boxes.length,
        delivered: boxes.filter(box => box.box_state === 'delivered').length,
        hasDeliveryZone: bodies.some(body => body.body_type === 'area' && body.box_drop_zone === true)
    };
}

export function boxesVictoryComplete(bodies) {
    const { total, delivered, hasDeliveryZone } = getCargoProgress(bodies);
    return hasDeliveryZone && total > 0 && delivered === total;
}

export function getNearestDeliveryZone(robot, bodies) {
    const zones = bodies.filter(body => body.body_type === 'area' && body.box_drop_zone && body.is_active);
    if (zones.length === 0) return null;
    return zones.reduce((closest, zone) =>
        Math.hypot(zone.x - robot.x, zone.y - robot.y) < Math.hypot(closest.x - robot.x, closest.y - robot.y)
            ? zone : closest
    );
}

function isInsideZone(point, zone) {
    return Math.hypot(point.x - zone.x, point.y - zone.y) < zone.radius;
}

function deliverBox(box, zone, boxes) {
    const order = boxes.filter(other => other.box_state === 'delivered' && other.delivered_zone === zone.name).length;
    // Keep the dropped boxes visibly inside the zone, in a compact stack.
    const spacing = Math.min(16, Math.max(4, zone.radius / 5));
    box.x = zone.x + ((order % 3) - 1) * spacing;
    box.y = zone.y + (Math.floor(order / 3) - 1) * spacing;
    box.box_state = 'delivered';
    box.carried_by = null;
    box.delivered_zone = zone.name;
    box.pickup_blocked_by = null;
}

/**
 * Picking up is automatic within 19 px. A robot carries at most one box.
 * Entering an active delivery zone deposits the box permanently. An optional
 * {drop_box: true} robot desire drops it on the floor outside the zone.
 */
export function updateCargoInteractions(robots, bodies) {
    const boxes = getCargoBoxes(bodies);
    if (!boxes.length) return;
    const zones = bodies.filter(body => body.body_type === 'area' && body.box_drop_zone && body.is_active);

    // Boxes already lying in a delivery zone count, even without a robot.
    for (const box of boxes) {
        if (box.box_state !== 'ground') continue;
        const zone = zones.find(area => isInsideZone(box, area));
        if (zone) {
            deliverBox(box, zone, boxes);
            continue;
        }
        if (box.pickup_blocked_by) {
            const owner = robots.find(robot => robot.name === box.pickup_blocked_by);
            if (!owner || Math.hypot(owner.x - box.x, owner.y - box.y) > BOX_REPICK_DISTANCE) {
                box.pickup_blocked_by = null;
            }
        }
    }

    for (const robot of robots) {
        const carried = boxes.find(box => box.box_state === 'carried' && box.carried_by === robot.name);
        if (carried) {
            robot.carrying_box = carried.name;
            const zone = zones.find(area => isInsideZone(robot, area));
            if (zone) {
                deliverBox(carried, zone, boxes);
                robot.carrying_box = null;
            } else if (robot.lastDesire && robot.lastDesire.drop_box === true) {
                // Put it ahead of the robot rather than under its centre.
                carried.x = robot.x + Math.cos(robot.angle) * 22;
                carried.y = robot.y + Math.sin(robot.angle) * 22;
                carried.box_state = 'ground';
                carried.carried_by = null;
                carried.pickup_blocked_by = robot.name;
                robot.carrying_box = null;
            }
            continue;
        }

        robot.carrying_box = null;
        // The closest available box wins; a second box cannot be picked up.
        const available = boxes
            .filter(box => box.box_state === 'ground' && box.pickup_blocked_by !== robot.name)
            .map(box => ({ box, distance: Math.hypot(box.x - robot.x, box.y - robot.y) }))
            .filter(item => item.distance <= BOX_PICKUP_RADIUS)
            .sort((a, b) => a.distance - b.distance);
        if (available.length) {
            const box = available[0].box;
            box.box_state = 'carried';
            box.carried_by = robot.name;
            box.pickup_blocked_by = null;
            robot.carrying_box = box.name;
        }
    }
}
