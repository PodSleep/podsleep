import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { DeepPartial } from 'ts-essentials';
import type { DeviceStatus } from '@api/deviceStatusSchema';
import { NAP_LENGTHS, useBoost, useBoostActions, useDeviceStatus, useNapActions, useNaps, useSave, useSchedules, useSettings, useUnit, type Boost } from './data';
import { useApp } from './store';
import { clamp, cToF, fmtTemp, fmtTime, fToC, MAX_F, MIN_F, nightKey, roundHalf, scheduledTempNow, stepTemp, tempColor, tempFrac, tempSoft, tempTint, toMin, type Side, type Unit } from './lib';
import { flash, Icon, Loading } from './ui';
import BedHero from './BedHero';

/** Nap's gold, as "r,g,b". */
const GOLD = '220,189,120';

const greeting = () => {
  const h = new Date().getHours();
  if (h < 5) return 'Good night';
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
};

const useNow = (active: boolean) => {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [active]);
  return now;
};

// Dial: a 270° arc, coloured along the temperature scale, with a dot at the target.
const R = 52;
const CX = 64;
const CY = 62;
const at = (f: number) => {
  const a = (135 + 270 * f) * Math.PI / 180;
  return [CX + R * Math.cos(a), CY + R * Math.sin(a)];
};
// Where a point on the dial sits along the arc (0 = coolest, 1 = warmest). The gap at the
// bottom snaps to whichever end you came from.
const fracAt = (el: SVGSVGElement, x: number, y: number, last: number) => {
  const r = el.getBoundingClientRect();
  const px = (x - r.left) / r.width * 128;
  const py = (y - r.top) / r.height * 112;
  const deg = Math.atan2(py - CY, px - CX) * 180 / Math.PI;
  const rel = ((deg - 135) % 360 + 360) % 360;
  if (rel > 270) return last > 0.5 ? 1 : 0;
  return rel / 270;
};

const Dial = ({ value, frac, colourF, label, onDrag, onDrop, onKey }: {
  value: string; frac: number; colourF: number; label: string;
  onDrag: (frac: number) => void; onDrop: () => void; onKey: (dir: 1 | -1) => void;
}) => {
  const [x0, y0] = at(0);
  const [x1, y1] = at(1);
  const [kx, ky] = at(frac);
  const [dragging, setDragging] = useState(false);
  const move = (e: React.PointerEvent<SVGSVGElement>) => onDrag(fracAt(e.currentTarget, e.clientX, e.clientY, frac));
  return (
    <div style={ { position: 'relative', width: '100%', maxWidth: 122, aspectRatio: '128 / 112', justifySelf: 'center' } }>
      <svg viewBox="0 0 128 112" width="100%" height="100%"
           role="slider" tabIndex={ 0 } aria-label={ label } aria-valuetext={ value }
           aria-valuemin={ 0 } aria-valuemax={ 100 } aria-valuenow={ Math.round(frac * 100) }
           onPointerDown={ (e) => { e.currentTarget.setPointerCapture(e.pointerId); setDragging(true); move(e); } }
           onPointerMove={ (e) => { if (dragging) move(e); } }
           onPointerUp={ () => { if (dragging) { setDragging(false); onDrop(); } } }
           onPointerCancel={ () => { if (dragging) { setDragging(false); onDrop(); } } }
           onKeyDown={ (e) => {
             if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { e.preventDefault(); onKey(1); }
             if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { e.preventDefault(); onKey(-1); }
           } }
           style={ { display: 'block', overflow: 'visible', touchAction: 'none', cursor: 'pointer', outline: 'none' } }>
        { /* wide invisible stroke so the whole ring is easy to grab */ }
        <path d={ `M${x0} ${y0} A${R} ${R} 0 1 1 ${x1} ${y1}` } fill="none" stroke="transparent" strokeWidth="30" strokeLinecap="round"/>
        <path d={ `M${x0} ${y0} A${R} ${R} 0 1 1 ${x1} ${y1}` } fill="none" stroke="#34323a" strokeWidth="5" strokeLinecap="round" style={ { pointerEvents: 'none' } }/>
        { (() => {
          // Always a short stub of colour, so the coolest setting still shows its colour.
          const f = Math.max(frac, 0.05);
          const [ex, ey] = at(f);
          return (
            <path d={ `M${x0} ${y0} A${R} ${R} 0 ${f * 270 > 180 ? 1 : 0} 1 ${ex} ${ey}` } fill="none" stroke={ tempColor(colourF) } strokeWidth="5" strokeLinecap="round"
                  style={ { filter: `drop-shadow(0 0 5px ${tempTint(colourF, .55)})`, pointerEvents: 'none', transition: 'stroke .4s' } }/>
          );
        })() }
        <circle cx={ kx } cy={ ky } r={ dragging ? 9 : 6.5 } fill="#fff" stroke={ tempColor(colourF) } strokeWidth={ 2 }
                style={ { filter: `drop-shadow(0 0 6px ${tempColor(colourF)})`, transition: 'r .15s', pointerEvents: 'none' } }/>
      </svg>
      <div aria-live="polite" style={ { position: 'absolute', left: 0, right: 0, top: '30%', textAlign: 'center', pointerEvents: 'none' } }>
        <div className="num" style={ { fontSize: value.length > 4 ? 'clamp(24px, 8vw, 30px)' : 'clamp(30px, 10vw, 38px)', fontWeight: 600, letterSpacing: -1, lineHeight: 1 } }>{ value }</div>
        <div style={ { marginTop: 6, fontSize: 11, color: 'var(--muted)' } }>Target</div>
      </div>
    </div>
  );
};

/** A dial position to a temperature, on the same steps as − and + (half a degree in °C). */
const fracToF = (frac: number, unit: Unit) => {
  const f = MIN_F + frac * (MAX_F - MIN_F);
  const snapped = unit === 'C' ? Math.round(cToF(roundHalf(fToC(f)))) : Math.round(f);
  return clamp(snapped, MIN_F, MAX_F);
};

export default function Home() {
  const { data: ds } = useDeviceStatus();
  const { data: settings } = useSettings();
  const { data: schedules } = useSchedules();
  const unit = useUnit();
  const save = useSave();
  const { side, setSide, say } = useApp();
  const { data: boost = null } = useBoost();
  const boostApi = useBoostActions();
  const qc = useQueryClient();
  const { data: naps = null } = useNaps();
  const napApi = useNapActions();
  const now = useNow(!!boost || !!naps?.left || !!naps?.right);
  const [dragF, setDragF] = useState<number | null>(null);
  const [napOpen, setNapOpen] = useState(false);
  const napRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (napOpen) napRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [napOpen]);

  if (!ds || !settings) return <div className="page"><Loading/></div>;

  const st = ds[side];
  const on = st.isOn;
  const t = dragF ?? st.targetTemperatureF;
  const cur = st.currentTemperatureF;
  const boostHere = !!boost && boost.sides.includes(side);
  const heating = on && t - cur >= 1;
  const cooling = on && cur - t >= 1;
  const mins = Math.max(4, Math.round(Math.abs(t - cur) * 5));
  const secsLeft = boost ? Math.max(0, Math.ceil((boost.until - now) / 1000)) : 0;
  const clock = `${Math.floor(secsLeft / 60)}:${String(secsLeft % 60).padStart(2, '0')}`;
  const nap = naps?.[side] ?? null;
  const napSecs = nap ? Math.max(0, Math.ceil((nap.until - now) / 1000)) : 0;
  const napClock = `${Math.floor(napSecs / 60)}:${String(napSecs % 60).padStart(2, '0')}`;
  const status = !on ? 'Off'
    : boostHere ? `${boost!.kind === 'cold' ? 'Cold Shot' : 'Heat Boost'} · ${clock}`
      : nap ? `Nap · wake ${fmtTime(new Date(nap.until).getHours() * 60 + new Date(nap.until).getMinutes())}`
        : heating ? `↑ ${fmtTemp(t, unit)} · ~${mins}m` : cooling ? `↓ ${fmtTemp(t, unit)} · ~${mins}m` : 'Holding';
  // The colour a side shows everywhere (bed, dial, chip, tiles): what it's set to, so a change
  // shows at once. During a Cold Shot or Heat Boost it follows the bed's actual temperature, so
  // the colour moves as the bed cools or warms.
  const colourOf = (s: Side) => {
    if (s === side && dragF !== null) return dragF;
    const d = ds[s];
    return boost && boost.sides.includes(s) && d.isOn ? d.currentTemperatureF : d.targetTemperatureF;
  };
  const colourF = { left: colourOf('left'), right: colourOf('right') };
  const cf = boostHere ? t : colourF[side];
  const chip = !on ? { background: '#2e2d33', color: '#a29ea8' }
    : nap && !boostHere ? { background: `rgba(${GOLD},.16)`, color: '#e6cf9c' }
      : { background: tempTint(cf, .16), color: tempSoft(cf) };

  const patch = (v: Partial<DeviceStatus['left']>) => ({ [side]: v }) as DeepPartial<DeviceStatus>;

  // Tapping the bed: an off side turns on and is selected; an unselected side is selected;
  // the selected side turns off. A side turned on during a scheduled night starts at the
  // temperature the schedule wants now (not on Away).
  const tapSide = async (s: Side) => {
    if (!ds[s].isOn) {
      setSide(s);
      const f = settings[s].awayMode ? undefined : scheduledTempNow(schedules?.[s]);
      void save.device({ [s]: f === undefined ? { isOn: true } : { isOn: true, targetTemperatureF: f } } as DeepPartial<DeviceStatus>);
      return;
    }
    if (s !== side) { setSide(s); return; }
    if (boost?.sides.includes(s)) await boostApi.stop(false);
    if (naps?.[s]) await napApi.stop(s);
    void save.device({ [s]: { isOn: false } } as DeepPartial<DeviceStatus>);
  };

  // Changing the temperature yourself ends a boost and keeps your change.
  const setTarget = async (f: number) => {
    if (boostHere) await boostApi.stop(false);
    void save.device(patch(on ? { targetTemperatureF: f } : { targetTemperatureF: f, isOn: true }));
  };
  const step = (dir: 1 | -1) => setTarget(stepTemp(t, dir, unit));
  const dropDial = () => {
    if (dragF !== null && dragF !== st.targetTemperatureF) void setTarget(dragF);
    setDragF(null);
  };

  // A side can't nap and boost at the same time: starting one ends the other.
  const startBoost = async (kind: Boost['kind']) => {
    if (boostHere && boost!.kind === kind) { void boostApi.stop(); return; }
    if (nap) await napApi.stop(side);
    qc.setQueryData<DeviceStatus>(['useDeviceStatus'], (old) => old
      ? { ...old, [side]: { ...old[side], isOn: true, targetTemperatureF: kind === 'cold' ? MIN_F : MAX_F } }
      : old);
    void boostApi.start(kind, [side]);
  };

  const awaySide: Side | null = settings.left.awayMode ? 'left' : settings.right.awayMode ? 'right' : null;

  const tonight = schedules?.[side]?.[nightKey(schedules?.[side])];
  const plan = tonight?.power.enabled
    ? `Bed on at ${fmtTime(toMin(tonight.power.on))}${tonight.alarm.enabled ? ` · alarm ${fmtTime(toMin(tonight.alarm.time))}` : ''}`
    : 'No schedule tonight';
  const waterOk = ds.waterLevel === 'true';

  const tapNap = () => {
    if (!naps) { say('Nap needs the PodSleep add-on on the Pod. Run the installer again.'); return; }
    if (nap) { void napApi.stop(side); return; }
    setNapOpen((o) => !o);
  };
  const startNap = async (minutes: number) => {
    setNapOpen(false);
    if (boostHere) await boostApi.stop();
    qc.setQueryData<DeviceStatus>(['useDeviceStatus'], (old) => old ? { ...old, [side]: { ...old[side], isOn: true } } : old);
    void napApi.start(side, minutes);
  };

  const tileStyle = { minHeight: 88, borderRadius: 18, padding: '8px 4px', color: 'var(--text)', background: 'var(--card)',
    transition: 'border-color .4s, box-shadow .4s', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2 } as const;
  const tileName = { fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap', letterSpacing: -.2 } as const;

  const tile = (kind: 'cold' | 'heat' | 'nap') => {
    if (kind === 'nap') {
      const lit = !!nap || napOpen;
      return (
        <button key="nap" type="button" aria-pressed={ !!nap } aria-expanded={ napOpen } onClick={ tapNap }
                aria-label={ nap ? `End nap, ${napClock} left` : `Nap on the ${side} side` }
                style={ { ...tileStyle, border: `1px solid ${lit ? '#dcbd78' : 'var(--line)'}`, boxShadow: nap ? `0 0 18px rgba(${GOLD},.22)` : 'none' } }>
          <span style={ { width: 38, height: 38, borderRadius: 99, marginBottom: 4, display: 'grid', placeItems: 'center',
            border: `1px solid rgba(${GOLD},.45)`, color: '#dcbd78', background: nap ? `radial-gradient(rgba(${GOLD},.35), rgba(${GOLD},.1))` : 'transparent' } }>
            <Icon name="nap" size={ 19 }/>
          </span>
          <span style={ tileName }>Nap</span>
          <span style={ { fontSize: 12, color: '#e6cf9c' } }>{ nap ? napClock : '15–90 min' }</span>
        </button>
      );
    }
    const cold = kind === 'cold';
    const active = boostHere && boost!.kind === kind;
    const name = cold ? 'Cold Shot' : 'Heat Boost';
    // Each boost tile wears its temperature's colour; while running, the bed's live colour.
    const tf = active ? cf : cold ? MIN_F : MAX_F;
    const col = (a: number) => tempTint(tf, a);
    const soft = tempSoft(tf);
    return (
      <button key={ kind } type="button" aria-pressed={ active } onClick={ () => void startBoost(kind) }
              aria-label={ active ? `Stop ${name}, ${clock} left` : `${name}: ${cold ? 'coolest' : 'warmest'} for 15 minutes on the ${side} side` }
              style={ { ...tileStyle, border: `1px solid ${active ? tempColor(tf) : 'var(--line)'}`, boxShadow: active ? `0 0 18px ${col(.22)}` : 'none' } }>
        <span style={ { width: 38, height: 38, borderRadius: 99, marginBottom: 4, display: 'grid', placeItems: 'center',
          border: `1px solid ${col(.45)}`, color: soft,
          background: active ? `radial-gradient(${col(.35)}, ${col(.1)})` : 'transparent', boxShadow: active ? `0 0 16px ${col(.5)}` : 'none' } }>
          <Icon name={ cold ? 'snow' : 'flame' } size={ 20 }/>
        </span>
        <span style={ tileName }>{ name }</span>
        <span style={ { fontSize: 12, color: soft } }>{ active ? clock : '15 min' }</span>
      </button>
    );
  };

  return (
    <div className="page" style={ { paddingTop: 0 } }>
      <BedHero ds={ ds } unit={ unit } selected={ side } colourF={ colourF } onTap={ tapSide }>
        <h1 className="num" style={ { margin: 0, fontSize: 14, fontWeight: 600, letterSpacing: -.2, lineHeight: 1, color: '#aeaab2' } }>PodSleep</h1>
        <div style={ { marginTop: 7, fontSize: 17, fontWeight: 600, color: '#d9d5dc' } }>{ greeting() }</div>
        <div style={ { marginTop: 3, fontSize: 12.5, color: '#aeaab2' } }>{ plan }</div>
      </BedHero>

      { awaySide && (
        <div role="status" className="row" style={ { gap: 10, padding: '10px 14px', borderRadius: 16, background: 'rgba(183,166,255,.08)', border: '1px solid rgba(183,166,255,.22)', color: '#cfc4ff', fontSize: 14 } }>
          <Icon name="bag" size={ 16 }/>
          { settings.left.awayMode && settings.right.awayMode ? 'Both sides are on Away.'
            : `${awaySide === 'left' ? 'Left' : 'Right'} side is away. The ${awaySide === 'left' ? 'right' : 'left'} side runs the whole bed.` }
        </div>
      ) }

      { (!waterOk || ds.isPriming) && (
        <div role="status" className="row" style={ { gap: 10, padding: '10px 14px', borderRadius: 16, background: 'rgba(240,180,90,.10)', border: '1px solid rgba(240,180,90,.25)', color: 'var(--gold)', fontSize: 14 } }>
          <Icon name="drop" size={ 16 }/>{ !waterOk ? 'Water is low. Top up the Pod.' : 'Priming. The Pod may be noisy for a while.' }
        </div>
      ) }

      <section className="card" aria-label="Temperature" style={ { borderRadius: 24, padding: '12px 14px 12px', gap: 4 } }>
        <div className="between">
          <h2 style={ { margin: 0, fontSize: 13, fontWeight: 500, color: 'var(--muted)' } }>{ side === 'left' ? 'Left side' : 'Right side' }</h2>
          <span style={ { flex: 'none', whiteSpace: 'nowrap', padding: '5px 12px', borderRadius: 999, fontSize: 12.5, ...chip } }>{ status }</span>
        </div>
        <div style={ { display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,122px) minmax(0,1fr)', alignItems: 'center', gap: 10 } }>
          <button type="button" aria-label="Cooler" className="step cool" onClick={ (e) => { flash(e.currentTarget); void step(-1); } }
                  style={ { height: 56, borderRadius: 99 } }>
            <Icon name="minus" size={ 26 } width={ 2.2 }/>
          </button>
          <Dial value={ fmtTemp(t, unit) } frac={ tempFrac(t) } colourF={ on ? cf : t } label={ `${side === 'left' ? 'Left' : 'Right'} side target temperature` }
                onDrag={ (fr) => setDragF(fracToF(fr, unit)) } onDrop={ dropDial } onKey={ step }/>
          <button type="button" aria-label="Warmer" className="step warm" onClick={ (e) => { flash(e.currentTarget); void step(1); } }
                  style={ { height: 56, borderRadius: 99 } }>
            <Icon name="plus" size={ 26 } width={ 2.2 }/>
          </button>
        </div>
      </section>

      <div style={ { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 10 } }>
        { tile('cold') }{ tile('heat') }{ tile('nap') }
      </div>

      { napOpen && !nap && (
        <section ref={ napRef } className="card" aria-label="Nap length"
                 style={ { borderRadius: 18, padding: '10px 12px', gap: 8, scrollMarginBottom: 120, border: `1px solid rgba(${GOLD},.55)`, boxShadow: `0 0 18px rgba(${GOLD},.12)` } }>
          <div className="between">
            <span style={ { fontSize: 13, color: '#e6cf9c' } }>Nap, then the alarm wakes you</span>
            <button type="button" aria-label="Close" onClick={ () => setNapOpen(false) }
                    style={ { border: 0, background: 'transparent', color: 'var(--faint)', padding: 4, display: 'grid' } }>
              <Icon name="x" size={ 16 }/>
            </button>
          </div>
          <div className="seg" role="group" aria-label="Minutes">
            { NAP_LENGTHS.map((m) => (
              <button key={ m } type="button" onClick={ () => void startNap(m) } style={ { flex: 1, padding: 0, color: '#e6cf9c' } }>{ m }</button>
            )) }
          </div>
        </section>
      ) }
    </div>
  );
}
