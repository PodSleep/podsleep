import { useState, type ReactNode } from 'react';
import axios from '@api/api';
import { postAlarm } from '@api/alarm';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Settings as PodSettings } from '@api/settingsSchema';
import type { Schedules } from '@api/schedulesSchema.ts';
import { useVitalsRecords } from '@api/vitals';
import { useSleepRecords } from '@api/sleep';
import { useBackupAlarm, useDeviceStatus, useSave, useSchedules, useSettings, useUnit, type BackupAlarm } from './data';
import { useApp } from './store';
import { DAYS, DEFAULT_FEEL, fmtTime, toMin, type AlarmFeel, type Side } from './lib';
import { Icon, Loading, Switch, Tile, TILES, useConnection } from './ui';
import { AUTO, autoScene, sceneById, SCENES } from './scenes';
import { BACKDROPS, backdropById } from './backdrops';
import { sunTimes } from './sun';
import { ZONE_GROUPS, ZONES } from './zones';

type Gesture = 'doubleTap' | 'tripleTap' | 'quadTap';
type Tap = PodSettings['left']['taps']['doubleTap'];
const GESTURES: [Gesture, string][] = [['doubleTap', 'Double tap'], ['tripleTap', 'Triple tap'], ['quadTap', 'Four taps']];

const tapName = (t: Tap) => {
  if (t.type === 'temperature') {
    if (!t.amount) return 'Nothing';
    return t.change === 'increment' ? 'Warmer by 1°' : 'Cooler by 1°';
  }
  return t.behavior === 'snooze' ? 'Snooze alarm' : 'Dismiss alarm';
};
const tapFor = (name: string, snooze: number): Tap => {
  switch (name) {
    case 'Warmer by 1°': return { type: 'temperature', change: 'increment', amount: 1 };
    case 'Cooler by 1°': return { type: 'temperature', change: 'decrement', amount: 1 };
    case 'Snooze alarm': return { type: 'alarm', behavior: 'snooze', snoozeDuration: snooze, inactiveAlarmBehavior: 'none' };
    case 'Dismiss alarm': return { type: 'alarm', behavior: 'dismiss', snoozeDuration: snooze, inactiveAlarmBehavior: 'none' };
    default: return { type: 'temperature', change: 'increment', amount: 0 };
  }
};

/** One of Free Sleep's background jobs, as /services reports it. */
type Job = { status: string; timestamp: string; message?: string };
type Services = { biometrics: { enabled: boolean; jobs?: Record<string, Job | undefined> } };

const useServices = () => useQuery<Services>({
  queryKey: ['psServices'],
  queryFn: async () => (await axios.get('/services')).data,
});

/** PodSleep's afternoon night check (see server/src/routes/podsleep/nightAnalysis.ts). */
type NightCheck = {
  ranAt: string;
  error?: string | null;
  skipped?: string;
  nights: { hours: number; outcome: string }[];
};
type NightAnalysis = { installed: boolean; running: boolean; results: Partial<Record<Side, NightCheck>> };

const useNightAnalysis = () => useQuery<NightAnalysis | null>({
  queryKey: ['psNightAnalysis'],
  queryFn: async () => {
    try {
      return (await axios.get<NightAnalysis>('/podsleep/night-analysis')).data;
    } catch {
      return null;
    }
  },
  refetchInterval: (q) => (q.state.data?.running ? 5000 : false),
});

const BACKUP_MINUTES = [0, 5, 10, 15, 20, 30];
const AUTOMATIC = 'Automatic';
const clockOf = (d: Date) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).toLowerCase();
const sceneIntro = () => {
  const { sunrise, sunset, place } = sunTimes();
  return `How the room on Home is lit. Today: sunrise ${clockOf(sunrise)} · sunset ${clockOf(sunset)}${place ? ` in ${place}` : ''}.`;
};

/** "Just now", "12 min ago", "Today 7:05 am", "Tue 7:05 am". */
const ago = (ms: number) => {
  if (!Number.isFinite(ms) || ms <= 0) return 'Never';
  const mins = Math.round((Date.now() - ms) / 60_000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} min ago`;
  const d = new Date(ms);
  const time = clockOf(d);
  return d.toDateString() === new Date().toDateString() ? `Today ${time}` : `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`;
};
/** Free Sleep's timestamps are seconds or ISO strings; this gives milliseconds. */
const toMs = (t: number | string) => typeof t === 'number' ? (t < 1e12 ? t * 1000 : t) : Date.parse(t);

/** Settings › Sleep tracking: is each side's data actually coming in? */
const SensorStatus = ({ side, jobs, night }: { side: Side; jobs: Record<string, Job | undefined>; night?: NightCheck }) => {
  const [now] = useState(() => Date.now());
  const { data: vitals } = useVitalsRecords({ side, startTime: new Date(now - 86_400_000).toISOString(), endTime: new Date(now).toISOString() });
  const { data: sleeps } = useSleepRecords({ side, startTime: new Date(now - 14 * 86_400_000).toISOString(), endTime: new Date(now).toISOString() });
  const name = side === 'left' ? 'Left' : 'Right';
  const lastReading = (vitals || []).reduce((m, v) => Math.max(m, toMs(v.timestamp)), 0);
  const nights = (sleeps || []).length;
  const analyse = jobs[`analyzeSleep${name}`];
  const calibrate = jobs[`calibrate${name}`];
  const jobText = (j?: Job) => !j ? 'Not run yet' : j.status === 'failed' ? `Failed ${ago(Date.parse(j.timestamp))}` : ago(Date.parse(j.timestamp));
  const rows: [string, string, boolean][] = [
    ['Last heart reading', lastReading ? ago(lastReading) : 'None in the last day', !!lastReading],
    ['Nights detected (2 weeks)', `${nights}`, nights > 0],
    ['Sleep last analysed', jobText(analyse), analyse?.status !== 'failed'],
    ['Sensors calibrated', jobText(calibrate), calibrate?.status !== 'failed'],
    ...(night ? [[
      'PodSleep night check',
      night.error ? `Failed ${ago(Date.parse(night.ranAt))}`
        : night.skipped ? `${ago(Date.parse(night.ranAt))} · skipped, side not turned on`
          : `${ago(Date.parse(night.ranAt))} · ${night.nights.length ? night.nights.map((n) => `${n.hours} h ${n.outcome.startsWith('saved') ? 'saved' : n.outcome}`).join(', ') : 'no night found'}`,
      !night.error,
    ] as [string, string, boolean]] : []),
  ];
  return (
    <section style={ { display: 'flex', flexDirection: 'column', gap: 8 } } aria-label={ `${name} side sensors` }>
      <h2 className="label" style={ { marginLeft: 6, color: 'var(--faint)' } }>{ name } side</h2>
      <div className="list">
        { rows.map(([k, v, ok]) => (
          <div key={ k } className="row" style={ { minHeight: 50, padding: '10px 16px' } }>
            <span className="grow" style={ { fontSize: 15, color: 'var(--text-2)' } }>{ k }</span>
            <span style={ { fontSize: 14, color: ok ? 'var(--text)' : '#ffc89a' } }>{ v }</span>
          </div>
        )) }
      </div>
      { lastReading > 0 && nights === 0 && (
        <div className="small muted" style={ { margin: '0 6px', lineHeight: 1.5 } }>
          Readings are coming in, but Free Sleep hasn't detected a night yet. This is a known issue on some Pods; the Sleep tab shows overnight readings instead.
        </div>
      ) }
      { [analyse, calibrate].filter((j) => j?.status === 'failed' && j.message).map((j, k) => (
        <div key={ k } className="small" style={ { margin: '0 6px', color: '#ffc89a' } }>{ j!.message }</div>
      )) }
    </section>
  );
};

const Row = ({ icon, color, title, value, onClick }: { icon: string; color: keyof typeof TILES; title: string; value: string; onClick: () => void }) => (
  <button type="button" onClick={ onClick } style={ { width: '100%', minHeight: 60, padding: '10px 14px', border: 0, background: 'transparent', color: 'var(--text)', display: 'flex', alignItems: 'center', gap: 12, textAlign: 'left' } }>
    <Tile icon={ icon } bg={ TILES[color][0] } fg={ TILES[color][1] }/>
    <span className="grow" style={ { fontSize: 15 } }>{ title }</span>
    <span className="muted" style={ { fontSize: 14 } }>{ value }</span>
    <span style={ { color: '#6f7789', display: 'flex' } }><Icon name="chevR" size={ 16 }/></span>
  </button>
);

const ToggleRow = ({ icon, color, title, on, onChange }: { icon: string; color: keyof typeof TILES; title: string; on: boolean; onChange: (v: boolean) => void }) => (
  <div style={ { minHeight: 60, padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 12 } }>
    <Tile icon={ icon } bg={ TILES[color][0] } fg={ TILES[color][1] }/>
    <span className="grow" style={ { fontSize: 15 } }>{ title }</span>
    <Switch on={ on } onChange={ onChange } label={ title }/>
  </div>
);

const Radios = ({ heading, options, value, onPick, dim }: { heading?: string; options: [string, string?][]; value: string; onPick: (v: string) => void; dim?: boolean }) => (
  <section style={ { display: 'flex', flexDirection: 'column', gap: 8, opacity: dim ? .45 : 1 } } aria-label={ heading || 'Options' }>
    { heading && <h2 className="label" style={ { marginLeft: 6, color: 'var(--faint)' } }>{ heading }</h2> }
    <div className="list" role="radiogroup" aria-label={ heading || 'Options' }>
      { options.map(([label, desc]) => {
        const on = label === value;
        return (
          <button key={ label } type="button" role="radio" aria-checked={ on } onClick={ () => onPick(label) }
                  style={ { width: '100%', minHeight: 56, padding: '10px 16px', border: 0, background: 'transparent', color: 'var(--text)', display: 'flex', alignItems: 'center', gap: 12, textAlign: 'left' } }>
            <span className="grow">
              <span style={ { display: 'block', fontSize: 15 } }>{ label }</span>
              { desc && <span style={ { display: 'block', fontSize: 12, color: 'var(--faint)', marginTop: 2 } }>{ desc }</span> }
            </span>
            <span style={ { width: 22, height: 22, borderRadius: 99, border: `2px solid ${on ? 'var(--accent)' : '#3a3a44'}`, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' } }>
              <span style={ { width: 10, height: 10, borderRadius: 99, background: on ? 'var(--accent)' : 'transparent' } }/>
            </span>
          </button>
        );
      }) }
    </div>
  </section>
);

const Sub = ({ title, back, onBack, intro, children }: { title: string; back: string; onBack: () => void; intro?: string; children: ReactNode }) => (
  <div className="page" style={ { gap: 18 } }>
    <header style={ { display: 'flex', flexDirection: 'column', gap: 6 } }>
      <button type="button" onClick={ onBack } style={ { alignSelf: 'flex-start', minHeight: 44, padding: '0 12px 0 4px', border: 0, background: 'transparent', color: 'var(--accent)', fontSize: 15, fontWeight: 500, display: 'flex', alignItems: 'center', gap: 4 } }>
        <Icon name="chevL" width={ 2.2 }/>{ back }
      </button>
      <h1 className="h1" style={ { fontSize: 26 } }>{ title }</h1>
      { intro && <p className="muted" style={ { margin: 0, fontSize: 14, lineHeight: 1.5 } }>{ intro }</p> }
    </header>
    { children }
  </div>
);

const INTENSITY: [string, number][] = [['Gentle', 30], ['Medium', 60], ['Strong', 100]];
const LENGTH: [string, number][] = [['30 sec', 30], ['1 min', 60], ['2 min', 120], ['3 min', 180]];
const SNOOZE: [string, number][] = [['1 min', 60], ['3 min', 180], ['5 min', 300], ['9 min', 540], ['10 min', 600]];
const LIGHT: [string, number, string?][] = [['Off', 0], ['Low', 20, '20%, good for a dark bedroom'], ['Medium', 50, '50%'], ['High', 100, '100%']];
const nearest = <T,>(list: [string, number, ...T[]][], v: number) => list.reduce((best, x) => Math.abs(x[1] - v) < Math.abs(best[1] - v) ? x : best)[0];

export default function Settings() {
  const { data: settings } = useSettings();
  const { data: ds } = useDeviceStatus();
  // Free Sleep only reads taps on Pod 4 and 5 covers; a Pod 3 cover has no tap sensors.
  const hasTaps = !!ds && ds.coverVersion !== 'Pod 3';
  const { data: schedules } = useSchedules();
  const { data: services } = useServices();
  const conn = useConnection();
  const { data: nightCheck } = useNightAnalysis();
  const { data: backup } = useBackupAlarm();
  const [checking, setChecking] = useState(false);
  const qc = useQueryClient();
  const unit = useUnit();
  const save = useSave();
  const { side, night, setNight, setShowLevel, say, scene, setScene, backdrop, setBackdrop } = useApp();
  const [page, setPage] = useState<string>('root');
  // The zone shown when Time zone was opened, so its group stays on top while you pick.
  const [openedZone, setOpenedZone] = useState('');
  const [testing, setTesting] = useState(false);

  if (!settings || !ds || !schedules) return <div className="page"><Loading/></div>;

  const firstAlarm = schedules[side]?.monday?.alarm;
  const feel: AlarmFeel = firstAlarm ? { vibrationPattern: firstAlarm.vibrationPattern, vibrationIntensity: firstAlarm.vibrationIntensity, duration: firstAlarm.duration } : DEFAULT_FEEL;
  const taps = settings[side].taps;
  const snoozeTap = GESTURES.map(([g]) => taps[g]).find((t) => t.type === 'alarm');
  const snooze = snoozeTap && snoozeTap.type === 'alarm' ? snoozeTap.snoozeDuration : 300;

  const setFeel = (patch: Partial<AlarmFeel>) => {
    const next = { ...feel, ...patch };
    const all: Partial<Schedules> = {};
    (['left', 'right'] as const).forEach((s) => {
      (all as any)[s] = Object.fromEntries(DAYS.map((d) => [d.key, { alarm: { ...schedules[s][d.key].alarm, ...next } }]));
    });
    void save.schedules(all);
  };
  const setBackup = async (minutesAfter: number) => {
    qc.setQueryData<BackupAlarm | null>(['psBackupAlarm'], (old) => old && { ...old, [side]: { minutesAfter } });
    try {
      await axios.post('/podsleep/backup-alarm', { side, minutesAfter });
      say(minutesAfter ? `Backup alarm ${minutesAfter} min after` : 'Backup alarm off');
    } catch {
      say('Could not save the backup alarm');
    }
    qc.invalidateQueries({ queryKey: ['psBackupAlarm'] });
  };
  const setTap = (g: Gesture, name: string) => {
    const t = tapFor(name, snooze);
    void save.settings({ left: { taps: { [g]: t } }, right: { taps: { [g]: t } } });
  };
  const setSnooze = (seconds: number) => {
    const patch: any = { left: { taps: {} }, right: { taps: {} } };
    (['left', 'right'] as const).forEach((s) => GESTURES.forEach(([g]) => {
      const t = settings[s].taps[g];
      if (t.type === 'alarm') patch[s].taps[g] = { ...t, snoozeDuration: seconds };
    }));
    void save.settings(patch);
  };
  const test = async () => {
    setTesting(true);
    try {
      await postAlarm({ side, vibrationIntensity: feel.vibrationIntensity, vibrationPattern: feel.vibrationPattern, duration: Math.min(feel.duration, 10), force: true });
    } catch {
      say('Couldn’t reach the Pod. Try again.');
    }
    window.setTimeout(() => setTesting(false), 4000);
  };
  const setTracking = async (enabled: boolean) => {
    qc.setQueryData(['psServices'], { ...services, biometrics: { ...services?.biometrics, enabled } });
    try { await axios.post('/services', { biometrics: { enabled } }); } catch { say('Couldn’t reach the Pod. Try again.'); }
    qc.invalidateQueries({ queryKey: ['psServices'] });
  };

  const unitName = unit === 'L' ? 'Level' : unit === 'F' ? '°F' : '°C';
  const nightLabel = (v: string, _kind?: 'start' | 'end') => v === 'bed' ? 'At bed-on time' : v === 'alarm' ? 'At alarm time' : fmtTime(toMin(v));
  const tzName = ZONES.find(([k]) => k === settings.timeZone)?.[1] || settings.timeZone.split('/').pop()!.replace('_', ' ');
  const back = () => setPage(page.startsWith('tap-') ? 'taps' : 'root');

  if (page === 'units') return (
    <Sub title="Temperature units" back="Settings" onBack={ back }>
      <Radios value={ unitName } options={ [['°C', 'Celsius, 13° to 43.5°'], ['°F', 'Fahrenheit, 55° to 110°'], ['Level', 'Eight Sleep style, −10 to +10']] }
              onPick={ (v) => { setShowLevel(v === 'Level'); if (v !== 'Level') void save.settings({ temperatureFormat: v === '°F' ? 'fahrenheit' : 'celsius' }); } }/>
    </Sub>
  );
  if (page === 'night') return (
    <Sub title="Night mode" back="Settings" onBack={ back } intro="Dims the screen and warms its colours, so checking your phone in bed is gentler on your eyes.">
      <div className="list"><div className="row" style={ { minHeight: 60, padding: '10px 16px' } }><span className="grow" style={ { fontSize: 15 } }>Night mode</span><Switch on={ night.enabled } onChange={ (v) => setNight({ enabled: v }) } label="Night mode"/></div></div>
      <Radios heading="Turns on" dim={ !night.enabled } value={ nightLabel(night.start, 'start') } options={ [['8:30 pm'], ['9:00 pm'], ['9:30 pm'], ['At bed-on time']] }
              onPick={ (v) => setNight({ start: v === 'At bed-on time' ? 'bed' : v === '8:30 pm' ? '20:30' : v === '9:00 pm' ? '21:00' : '21:30' }) }/>
      <Radios heading="Turns off" dim={ !night.enabled } value={ nightLabel(night.end, 'end') } options={ [['6:30 am'], ['7:00 am'], ['At alarm time']] }
              onPick={ (v) => setNight({ end: v === 'At alarm time' ? 'alarm' : v === '6:30 am' ? '06:30' : '07:00' }) }/>
    </Sub>
  );
  if (page === 'taps') return (
    <Sub title="Tap the cover" back="Settings" onBack={ back } intro="Control the Pod without your phone by tapping the side of the cover.">
      <div className="list">
        { GESTURES.map(([g, name]) => (
          <button key={ g } type="button" onClick={ () => setPage(`tap-${g}`) } style={ { width: '100%', minHeight: 56, padding: '10px 16px', border: 0, background: 'transparent', color: 'var(--text)', display: 'flex', alignItems: 'center', gap: 12, textAlign: 'left' } }>
            <span className="grow" style={ { fontSize: 15 } }>{ name }</span>
            <span className="muted" style={ { fontSize: 14 } }>{ tapName(taps[g]) }</span>
            <span style={ { color: '#6f7789', display: 'flex' } }><Icon name="chevR" size={ 16 }/></span>
          </button>
        )) }
      </div>
    </Sub>
  );
  if (page.startsWith('tap-')) {
    const g = page.slice(4) as Gesture;
    const name = GESTURES.find(([k]) => k === g)![1];
    return (
      <Sub title={ name } back="Tap the cover" onBack={ back }>
        <Radios value={ tapName(taps[g]) } options={ [['Warmer by 1°'], ['Cooler by 1°'], ['Snooze alarm'], ['Dismiss alarm'], ['Nothing']] } onPick={ (v) => setTap(g, v) }/>
      </Sub>
    );
  }
  if (page === 'alarm') return (
    <Sub title="Alarm" back="Settings" onBack={ back }>
      <Radios heading="Vibration" value={ feel.vibrationPattern === 'rise' ? 'Rise' : 'Double' } options={ [['Rise', 'Starts soft and builds'], ['Double', 'Two firm pulses, repeated']] }
              onPick={ (v) => setFeel({ vibrationPattern: v === 'Rise' ? 'rise' : 'double' }) }/>
      <Radios heading="Intensity" value={ nearest(INTENSITY, feel.vibrationIntensity) } options={ INTENSITY.map(([l, n]) => [l, `${n}%`]) }
              onPick={ (v) => setFeel({ vibrationIntensity: INTENSITY.find(([l]) => l === v)![1] }) }/>
      <Radios heading="Length" value={ nearest(LENGTH, feel.duration) } options={ LENGTH.map(([l]) => [l]) }
              onPick={ (v) => setFeel({ duration: LENGTH.find(([l]) => l === v)![1] }) }/>
      { hasTaps && <Radios heading="Snooze" value={ nearest(SNOOZE, snooze) } options={ SNOOZE.map(([l]) => [l]) }
              onPick={ (v) => setSnooze(SNOOZE.find(([l]) => l === v)![1]) }/> }
      { backup && (
        <section style={ { display: 'flex', flexDirection: 'column', gap: 8 } } aria-label="Backup alarm">
          <h2 className="label" style={ { marginLeft: 6, color: 'var(--faint)' } }>Backup alarm · { side === 'left' ? 'Left' : 'Right' } side</h2>
          <div className="list" style={ { padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 10 } }>
            <div className="seg" role="group" aria-label="Minutes after the main alarm" style={ { justifyContent: 'space-between' } }>
              { BACKUP_MINUTES.map((m) => (
                <button key={ m } type="button" aria-pressed={ backup[side].minutesAfter === m } onClick={ () => void setBackup(m) } style={ { flex: 1, padding: 0 } }>{ m || 'Off' }</button>
              )) }
            </div>
            <span style={ { fontSize: 12, color: 'var(--faint)' } }>
              { backup[side].minutesAfter
                ? `Buzzes again ${backup[side].minutesAfter} minutes after your alarm, whether or not you've got up.`
                : 'A second alarm, minutes after your main one. Goes off even if you\'re already up.' }
            </span>
          </div>
        </section>
      ) }
      <button type="button" className="btn fill big" onClick={ test } disabled={ testing } style={ { borderColor: testing ? 'var(--gold)' : undefined } }>
        <Icon name="wave" size={ 18 }/>{ testing ? 'Buzzing your side…' : 'Test on my side' }
      </button>
    </Sub>
  );
  if (page === 'water') return (
    <Sub title="Water and priming" back="Settings" onBack={ back } intro="Priming pushes air out of the water lines. Free Sleep only primes while the bed is empty.">
      <div className="list">
        <div className="row" style={ { minHeight: 60, padding: '10px 16px' } }><span className="grow" style={ { fontSize: 15 } }>Prime every day</span>
          <Switch on={ settings.primePodDaily.enabled } onChange={ (v) => void save.settings({ primePodDaily: { enabled: v } }) } label="Prime every day"/></div>
        <div className="row" style={ { minHeight: 52, padding: '10px 16px' } }><span className="grow" style={ { fontSize: 15, color: 'var(--text-2)' } }>Water level</span><span>{ ds.waterLevel === 'true' ? 'OK' : 'Low' }</span></div>
      </div>
      <Radios heading="Prime at" dim={ !settings.primePodDaily.enabled } value={ fmtTime(toMin(settings.primePodDaily.time)) }
              options={ [['10:00 am'], ['2:00 pm'], ['6:00 pm']] }
              onPick={ (v) => void save.settings({ primePodDaily: { time: v === '10:00 am' ? '10:00' : v === '2:00 pm' ? '14:00' : '18:00' } }) }/>
      <button type="button" className="btn fill big" disabled={ ds.isPriming } onClick={ () => { void save.device({ isPriming: true }); say('Priming started'); } }>
        { ds.isPriming ? 'Priming…' : 'Prime now' }
      </button>
    </Sub>
  );
  if (page === 'light') return (
    <Sub title="Pod light" back="Settings" onBack={ back } intro="Brightness of the light on the hub.">
      <Radios value={ nearest(LIGHT, ds.settings.ledBrightness) } options={ LIGHT.map(([l, , d]) => [l, d]) }
              onPick={ (v) => void save.device({ settings: { ledBrightness: LIGHT.find(([l]) => l === v)![1] } }) }/>
    </Sub>
  );
  if (page === 'scene') return (
    <Sub title="Scene" back="Settings" onBack={ back } intro={ sceneIntro() }>
      <Radios value={ scene === AUTO ? AUTOMATIC : sceneById(scene).name }
              options={ [[AUTOMATIC, `Follows the sun · now ${autoScene().name}`], ...SCENES.map((x): [string, string] => [x.name, x.about])] }
              onPick={ (v) => setScene(v === AUTOMATIC ? AUTO : SCENES.find((x) => x.name === v)!.id) }/>
    </Sub>
  );
  if (page === 'backdrop') return (
    <Sub title="Background" back="Settings" onBack={ back } intro="Behind Schedule, Sleep and Settings. Home always shows the room.">
      <Radios value={ backdropById(backdrop).name } options={ BACKDROPS.map((b): [string, string] => [b.name, b.about]) }
              onPick={ (v) => setBackdrop(BACKDROPS.find((b) => b.name === v)!.id) }/>
    </Sub>
  );
  if (page === 'tz') return (
    <Sub title="Time zone" back="Settings" onBack={ back } intro="Set from your phone when you open PodSleep. Schedules and alarms run on this clock.">
      { [...ZONE_GROUPS]
        // Your own region first.
        .sort(([, a], [, b]) => Number(b.some(([z]) => z === openedZone)) - Number(a.some(([z]) => z === openedZone)))
        // UTC only shows if the Pod is already on it.
        .map(([h, list]): [string, typeof list] => [h, list.filter(([z]) => z !== 'UTC' || settings.timeZone === 'UTC')])
        .filter(([, list]) => list.length > 0)
        .map(([h, list]) => (
          <Radios key={ h } heading={ h } value={ tzName } options={ list.map(([, city, region]): [string, string] => [city, region]) }
                  onPick={ (v) => void save.settings({ timeZone: ZONES.find(([, city]) => city === v)![0] as PodSettings['timeZone'] }) }/>
        )) }
    </Sub>
  );
  if (page === 'tracking') {
    const jobs = services?.biometrics?.jobs || {};
    const checkNow = async () => {
      setChecking(true);
      try {
        await axios.post('/podsleep/night-analysis', {}, { timeout: 1_200_000 });
        say('Last night checked');
      } catch {
        say('Couldn’t check last night. Try again later.');
      } finally {
        setChecking(false);
        qc.invalidateQueries({ queryKey: ['psNightAnalysis'] });
        qc.invalidateQueries({ queryKey: ['useSleepRecords'] });
      }
    };
    const stream = jobs.stream;
    return (
      <Sub title="Sleep tracking" back="Settings" onBack={ back } intro="Heart rate, HRV, breathing and nights in bed, from the sensors in the cover.">
        <div className="list">
          <div className="row" style={ { minHeight: 60, padding: '10px 16px' } }>
            <span className="grow" style={ { fontSize: 15 } }>Sleep tracking</span>
            <Switch on={ !!services?.biometrics?.enabled } onChange={ (v) => void setTracking(v) } label="Sleep tracking"/>
          </div>
          { services?.biometrics?.enabled && (
            <div className="row" style={ { minHeight: 50, padding: '10px 16px' } }>
              <span className="grow" style={ { fontSize: 15, color: 'var(--text-2)' } }>Sensor stream</span>
              <span style={ { fontSize: 14, color: stream?.status === 'failed' ? '#ffc89a' : 'var(--text)' } }>{ stream ? stream.status === 'failed' ? 'Stopped' : 'Running' : 'Not started' }</span>
            </div>
          ) }
        </div>
        { services?.biometrics?.enabled && (
          <>
            <SensorStatus side="left" jobs={ jobs } night={ nightCheck?.results.left }/>
            <SensorStatus side="right" jobs={ jobs } night={ nightCheck?.results.right }/>
            { nightCheck?.installed && (
              <>
                <div className="small muted" style={ { margin: '0 6px', lineHeight: 1.5 } }>
                  Each afternoon PodSleep looks at the whole of last night again, after you've got up, and saves any night Free Sleep missed or cut short.
                </div>
                <button type="button" className="btn fill big" disabled={ nightCheck.running || checking } onClick={ () => void checkNow() }>
                  { nightCheck.running || checking ? 'Checking last night…' : 'Check last night now' }
                </button>
              </>
            ) }
          </>
        ) }
      </Sub>
    );
  }
  if (page === 'about') return (
    <Sub title="About" back="Settings" onBack={ back }>
      <div className="list">
        { [['PodSleep', '1.1.0'], ['Free Sleep', ds.freeSleep.version], ['Hub', ds.hubVersion], ['Cover', ds.coverVersion], ['Wi-Fi signal', `${ds.wifiStrength}%`]].map(([k, v]) => (
          <div key={ k } className="row" style={ { minHeight: 52, padding: '10px 16px' } }><span className="grow" style={ { fontSize: 15, color: 'var(--text-2)' } }>{ k }</span><span>{ v }</span></div>
        )) }
      </div>
    </Sub>
  );

  const groups: [string, ReactNode[]][] = [
    ['Comfort', [
      <Row key="u" icon="thermo" color="warm" title="Temperature units" value={ unitName } onClick={ () => setPage('units') }/>,
      <Row key="n" icon="moon" color="violet" title="Night mode" value={ night.enabled ? `${nightLabel(night.start, 'start').replace('At bed-on time', 'Bed on')} – ${nightLabel(night.end, 'end').replace('At alarm time', 'Alarm')}` : 'Off' } onClick={ () => setPage('night') }/>,
      ...(hasTaps ? [<Row key="t" icon="tap" color="blue" title="Tap the cover" value="3 gestures" onClick={ () => setPage('taps') }/>] : []),
      <Row key="sc" icon="sun" color="gold" title="Scene" value={ scene === AUTO ? AUTOMATIC : sceneById(scene).name } onClick={ () => setPage('scene') }/>,
      <Row key="bg" icon="sun" color="violet" title="Background" value={ backdropById(backdrop).name } onClick={ () => setPage('backdrop') }/>,
      <Row key="a" icon="alarm" color="gold" title="Alarm" value={ `${feel.vibrationPattern === 'rise' ? 'Rise' : 'Double'} · ${nearest(INTENSITY, feel.vibrationIntensity)}` } onClick={ () => setPage('alarm') }/>,
    ]],
    ['Pod', [
      <Row key="w" icon="drop" color="blue" title="Water and priming" value={ settings.primePodDaily.enabled ? `Daily, ${fmtTime(toMin(settings.primePodDaily.time))}` : 'Manual' } onClick={ () => setPage('water') }/>,
      <Row key="l" icon="bulb" color="gold" title="Pod light" value={ nearest(LIGHT, ds.settings.ledBrightness) } onClick={ () => setPage('light') }/>,
      <Row key="z" icon="globe" color="grey" title="Time zone" value={ tzName } onClick={ () => { setOpenedZone(settings.timeZone); setPage('tz'); } }/>,
    ]],
    ['System', [
      <Row key="s" icon="pulse" color="green" title="Sleep tracking"
           value={ services?.biometrics?.enabled ? services.biometrics.jobs?.stream?.status === 'failed' ? 'Check sensors' : 'On' : 'Off' } onClick={ () => setPage('tracking') }/>,
      <ToggleRow key="r" icon="restart" color="grey" title="Restart daily" on={ settings.rebootDaily } onChange={ (v) => void save.settings({ rebootDaily: v }) }/>,
      <Row key="ab" icon="info" color="grey" title="About" value="PodSleep 1.1.0" onClick={ () => setPage('about') }/>,
    ]],
  ];

  return (
    <div className="page" style={ { gap: 18 } }>
      <header className="between">
        <h1 className="h1">Settings</h1>
        <span className="row small" style={ { gap: 6, padding: '6px 12px', borderRadius: 999, border: '1px solid #34323a', color: 'var(--text-2)' } }>
          <span style={ { width: 7, height: 7, borderRadius: 99, background: conn.state === 'ok' ? 'var(--green)' : '#f0a65a' } }/>{ conn.state === 'ok' ? 'Pod connected' : 'Reconnecting…' }
        </span>
      </header>
      { groups.map(([h, rows]) => (
        <section key={ h } aria-label={ h } style={ { display: 'flex', flexDirection: 'column', gap: 8 } }>
          <h2 className="label" style={ { marginLeft: 6, color: 'var(--faint)' } }>{ h }</h2>
          <div className="list">{ rows }</div>
        </section>
      )) }
    </div>
  );
}
