// PodSleep: one-address commands, for Bluetooth buttons, Samsung Routines, HTTP Shortcuts, Home Assistant and the like.
// Each command is a single address that works as GET or POST, so even the simplest button can call it:
//
//   /api/podsleep/command/<name>?side=left|right|both
//
//   bed-on, bed-off               turn the side on or off (on during a scheduled night: at the schedule's temperature)
//   warmer, cooler                1 °C (2 °F) up or down; turns the side on if it was off
//   cold-shot, heat-boost         15 minutes at the coolest or warmest, then back to how it was
//   stop-boost                    end Cold Shot / Heat Boost now and put the bed back
//   nap [&minutes=30]             nap with an alarm at the end (one side only; 10-90 minutes)
//   stop-nap                      end the nap now, without the alarm
//
// Replies with { ok, message } so a button app can show or speak the result.
import express, { Request, Response } from 'express';
import type { DeepPartial } from 'ts-essentials';
import type { DeviceStatus } from '../deviceStatus/deviceStatusSchema.js';
import type { Side } from '../../db/schedulesSchema.js';
import logger from '../../logger.js';
import { connectFranken } from '../../8sleep/frankenServer.js';
import { updateDeviceStatus } from '../deviceStatus/updateDeviceStatus.js';
import { cancelBoost, currentBoost, restore, startBoost } from '../boost/boost.js';
import { NAP_MINUTES, startNap, stopNap } from './nap.js';
import { scheduledTemperatureNow } from './scheduleNow.js';
const MIN_F = 55;
const MAX_F = 110;
const STEP_F = 2; // about 1 °C
class CommandError extends Error {
}
/** Which sides a command applies to, from ?side= (left, right or both). */
const sidesFrom = (value: unknown, allowBoth: boolean): Side[] => {
    if (value === 'left' || value === 'right')
        return [value];
    if (value === 'both' && allowBoth)
        return ['left', 'right'];
    throw new CommandError(allowBoth ? 'Add ?side=left, right or both' : 'Add ?side=left or right');
};
/** A manual change to a side ends any boost on it, keeping your change (as the app does). */
const endBoostOn = (sides: Side[]) => {
    const boost = currentBoost();
    if (boost && boost.sides.some((side) => sides.includes(side)))
        cancelBoost();
};
/** Steps each side's temperature. During a boost it steps from the temperature before the boost, not the boost's extreme. */
const nudge = async (sides: Side[], stepF: number) => {
    const status = await (await connectFranken()).getDeviceStatus();
    const before = currentBoost()?.previous ?? {};
    endBoostOn(sides);
    const update: DeepPartial<DeviceStatus> = {};
    for (const side of sides) {
        const from = before[side]?.targetTemperatureF ?? status[side].targetTemperatureF;
        const next = Math.min(MAX_F, Math.max(MIN_F, from + stepF));
        update[side] = { targetTemperatureF: next, isOn: true };
    }
    await updateDeviceStatus(update);
};
const sideNames = (sides: Side[]) => (sides.length === 2 ? 'Both sides' : sides[0] === 'left' ? 'Left side' : 'Right side');
/** Runs one command and returns a short message describing what happened. */
const runCommand = async (name: string, query: Request['query']): Promise<string> => {
    switch (name) {
        case 'bed-on':
        case 'bed-off': {
            const sides = sidesFrom(query.side, true);
            const isOn = name === 'bed-on';
            endBoostOn(sides);
            if (!isOn)
                for (const side of sides)
                    await stopNap(side);
            // A side switched on during a scheduled night starts at the schedule's temperature for now.
            const status = isOn ? await (await connectFranken()).getDeviceStatus() : undefined;
            const update: DeepPartial<DeviceStatus> = {};
            for (const side of sides) {
                const scheduled = status && !status[side].isOn ? await scheduledTemperatureNow(side) : undefined;
                update[side] = scheduled === undefined ? { isOn } : { isOn, targetTemperatureF: scheduled };
            }
            await updateDeviceStatus(update);
            return `${sideNames(sides)} ${isOn ? 'on' : 'off'}`;
        }
        case 'warmer':
        case 'cooler': {
            const sides = sidesFrom(query.side, true);
            await nudge(sides, name === 'warmer' ? STEP_F : -STEP_F);
            return `${sideNames(sides)} ${name === 'warmer' ? 'warmer' : 'cooler'} by 1°`;
        }
        case 'cold-shot':
        case 'heat-boost': {
            const sides = sidesFrom(query.side, true);
            for (const side of sides)
                await stopNap(side); // one thing at a time: a boost ends the nap
            await startBoost(name === 'cold-shot' ? 'cold' : 'heat', sides);
            return `${name === 'cold-shot' ? 'Cold Shot' : 'Heat Boost'} for 15 minutes`;
        }
        case 'stop-boost':
            if (!currentBoost())
                return 'No boost running';
            await restore('stopped by command');
            return 'Boost stopped';
        case 'nap': {
            const [side] = sidesFrom(query.side, false);
            const minutes = query.minutes === undefined ? 30 : Number(query.minutes);
            if (!NAP_MINUTES.includes(minutes))
                throw new CommandError(`minutes must be one of ${NAP_MINUTES.join(', ')}`);
            if (currentBoost()?.sides.includes(side))
                await restore('nap started'); // a nap ends the boost, putting the bed back
            await startNap(side, minutes);
            return `Nap for ${minutes} minutes`;
        }
        case 'stop-nap': {
            const [side] = sidesFrom(query.side, false);
            await stopNap(side);
            return 'Nap ended';
        }
        default:
            throw new CommandError(`Unknown command "${name}"`);
    }
};
const router = express.Router();
const handle = async (req: Request, res: Response) => {
    try {
        const name = String(req.params.name);
        const message = await runCommand(name, req.query);
        logger.info(`PodSleep command ${name}: ${message}`);
        res.json({ ok: true, message });
    }
    catch (error) {
        if (error instanceof CommandError) {
            res.status(400).json({ ok: false, message: error.message });
            return;
        }
        logger.error(error);
        res.status(500).json({ ok: false, message: 'The Pod could not do that just now' });
    }
};
router.get('/podsleep/command/:name', handle);
router.post('/podsleep/command/:name', handle);
export default router;
