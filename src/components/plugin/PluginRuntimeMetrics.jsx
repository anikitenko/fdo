import React, {useEffect, useId, useMemo, useState} from 'react';
import {Button, Callout, Card, FormGroup, HTMLSelect, Icon, InputGroup, Tag, Tooltip as InfoTooltip} from '@blueprintjs/core';
import {CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis} from 'recharts';
import {metricDensityReductionInterval} from '../../utils/system/metricDensityReductionInterval';
import * as styles from '../css/ManagePluginsDialog.module.css';

const MINUTE = 60_000;
const REFRESH_DELAY = 5_000;
const ranges = [
    {value: '5', label: 'Last 5 minutes'}, {value: '15', label: 'Last 15 minutes'},
    {value: '30', label: 'Last 30 minutes'}, {value: '60', label: 'Last hour'},
    {value: '120', label: 'Last 2 hours'}, {value: 'today', label: 'Today'},
    {value: 'custom', label: 'Custom range'},
];
const series = {
    cpu: {
        label: 'CPU utilization', unit: '%', description: 'CPU usage averaged over each sampling interval.',
        fields: [{key: 'cpu', label: 'CPU usage', color: '#3173b8'}],
    },
    memory: {
        label: 'Memory', unit: 'MiB', description: 'Working set is resident memory. Peak working set is the highest value since the process started.',
        fields: [
            {key: 'working', label: 'Working set', color: '#3173b8'},
            {key: 'peak', label: 'Peak working set', color: '#a65b20', dash: '5 3'},
            {key: 'private', label: 'Private memory', color: '#8a53aa', dash: '2 3'},
        ],
    },
    cpuTime: {
        label: 'CPU time', unit: 's', description: 'Cumulative CPU time since the process started. It resets when the process restarts.',
        fields: [{key: 'cpuTime', label: 'Total CPU time', color: '#3173b8'}],
    },
    wakeups: {
        label: 'Idle wakeups', unit: 'wakeups/s', description: 'Average idle CPU wakeups per second. Electron reports zero on Windows.',
        fields: [{key: 'wakeups', label: 'Idle wakeups', color: '#8a53aa'}],
    },
};

const numberFormat = new Intl.NumberFormat(undefined, {maximumFractionDigits: 2});
const dateTime = new Intl.DateTimeFormat(undefined, {dateStyle: 'medium', timeStyle: 'medium'});
const clockTime = new Intl.DateTimeFormat(undefined, {hour: 'numeric', minute: '2-digit'});
const checkTime = new Intl.DateTimeFormat(undefined, {hour: 'numeric', minute: '2-digit', second: '2-digit'});
const shortDate = new Intl.DateTimeFormat(undefined, {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'});
const formatValue = (value, unit) => Number.isFinite(value)
    ? `${numberFormat.format(value)}${unit === '%' ? '' : ' '}${unit}` : '—';

function windowFor(preset, end) {
    const day = new Date(end);
    day.setHours(0, 0, 0, 0);
    return [preset === 'today' ? day.getTime() : end - Number(preset) * MINUTE, end];
}

function localDateInput(time) {
    const date = new Date(time);
    return new Date(time - date.getTimezoneOffset() * MINUTE).toISOString().slice(0, 16);
}

function normalizeSamples(data, from, to) {
    if (!Array.isArray(data)) throw new Error('Invalid metric response.');
    const samples = new Map();
    for (const sample of data) {
        const {date, metric} = sample ?? {};
        if (!Number.isFinite(date) || date < from || date > to || !metric) continue;
        const read = (value, scale = 1) => Number.isFinite(value) && value >= 0 ? value / scale : null;
        const values = {
            cpu: read(metric.cpu?.percentCPUUsage),
            cpuTime: read(metric.cpu?.cumulativeCPUUsage),
            wakeups: read(metric.cpu?.idleWakeupsPerSecond),
            working: read(metric.memory?.workingSetSize, 1024),
            peak: read(metric.memory?.peakWorkingSetSize, 1024),
            private: read(metric.memory?.privateBytes, 1024),
        };
        if (Object.values(values).every(value => value === null)) continue;
        samples.set(date, {date, pid: metric.pid, started: metric.creationTime, ...values});
    }
    return [...samples.values()].sort((a, b) => a.date - b.date);
}

function chartSamples(samples, interval) {
    return samples.flatMap((sample, index) => {
        const previous = samples[index - 1];
        if (!previous) return [sample];
        const restarted = (previous.pid && sample.pid && previous.pid !== sample.pid)
            || (previous.started && sample.started && previous.started !== sample.started);
        return restarted || sample.date - previous.date > Math.max(25_000, interval * 2.5)
            ? [{date: (previous.date + sample.date) / 2}, sample] : [sample];
    });
}

function MetricInfo({label, description}) {
    const id = useId();
    return <>
        <InfoTooltip compact content={<span aria-hidden="true">{description}</span>}>
            <button type="button" className={styles['metrics-info']} aria-label={`About ${label}`} aria-describedby={id}>
                <Icon icon="info-sign" size={12} aria-hidden="true"/>
            </button>
        </InfoTooltip>
        <span id={id} hidden>{description}</span>
    </>;
}

export default function PluginRuntimeMetrics({pluginId, active}) {
    const id = useId();
    const [preset, setPreset] = useState('5');
    const [metric, setMetric] = useState('cpu');
    const [[fromInput, toInput], setInputs] = useState(() => windowFor('5', Date.now()).map(localDateInput));
    const [customRange, setCustomRange] = useState(null);
    const [rangeError, setRangeError] = useState('');
    const [revision, setRevision] = useState(0);
    const [result, setResult] = useState(null);
    const rangeKey = `${pluginId}/${preset}/${customRange?.join('/') || ''}`;
    const enabled = preset !== 'custom' || !!customRange;

    useEffect(() => {
        if (!enabled) return;
        let disposed = false;
        let timer;
        async function refresh() {
            const [from, to] = preset === 'custom' ? customRange : windowFor(preset, Date.now());
            setResult(previous => ({...previous, key: rangeKey,
                data: previous?.key === rangeKey ? previous.data : null, loading: true, error: ''}));
            try {
                const data = await window.electron.system.getPluginMetric(pluginId, from, to);
                if (!disposed) setResult({key: rangeKey, data: {samples: normalizeSamples(data, from, to), from, to, refreshedAt: Date.now()}, loading: false});
            } catch {
                if (!disposed) setResult(previous => ({...previous, loading: false, error: 'Could not load runtime metrics.'}));
            } finally {
                if (!disposed && preset !== 'custom') timer = setTimeout(refresh, REFRESH_DELAY);
            }
        }
        void refresh();
        return () => {disposed = true; clearTimeout(timer);};
    }, [enabled, pluginId, preset, customRange, rangeKey, revision]);

    const current = result?.key === rangeKey ? result : null;
    const data = current?.data;
    const samples = data?.samples ?? [];
    const latest = samples.at(-1);
    const group = series[metric];
    const interval = data ? metricDensityReductionInterval(data.to - data.from) : 1000;
    const chart = useMemo(() => chartSamples(data?.samples || [], interval), [data, interval]);
    const fields = group.fields.flatMap(field => {
        const values = samples.map(sample => sample[field.key]).filter(Number.isFinite).sort((a, b) => a - b);
        return values.length ? [{...field, count: values.length, max: values.at(-1),
            p95: values.length >= 20 ? values[Math.ceil(values.length * 0.95) - 1] : null}] : [];
    });
    const selectPreset = event => {
        const next = event.target.value;
        if (next === 'custom') {
            setInputs((data ? [data.from, data.to] : windowFor(preset, Date.now())).map(localDateInput));
        }
        setCustomRange(null);
        setRangeError('');
        setPreset(next);
    };
    const applyRange = event => {
        event.preventDefault();
        const from = new Date(fromInput).getTime(), to = new Date(toInput).getTime();
        if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) {
            setRangeError('Enter a start date and an end date after it.');
            return;
        }
        setRangeError('');
        setCustomRange([from, to]);
    };

    return <Card className={styles['operations-card']}>
        <section aria-labelledby={id + '-title'}>
            <header className={styles['operations-header']}>
                <div>
                    <h3 id={id + '-title'}>Runtime metrics</h3>
                    <p className="bp6-text-muted">CPU and memory for this plugin’s worker process.</p>
                </div>
                <Tag minimal intent={active ? 'success' : 'none'}>{active ? 'Active' : 'Inactive'}</Tag>
            </header>
            <div className={styles['metrics-controls']}>
                <FormGroup label="Time range" labelFor={id + '-range'}>
                    <HTMLSelect id={id + '-range'} options={ranges} value={preset} onChange={selectPreset}/>
                </FormGroup>
                <FormGroup label="Metric" labelFor={id + '-metric'}>
                    <HTMLSelect id={id + '-metric'} options={Object.entries(series).map(([value, entry]) => ({value, label: entry.label}))}
                        value={metric} onChange={event => setMetric(event.target.value)}/>
                </FormGroup>
                <Button icon="refresh" text="Refresh" disabled={!enabled || !current || current.loading} onClick={() => setRevision(value => value + 1)}/>
            </div>
            {preset === 'custom' && <form className={styles['metrics-controls']} onSubmit={applyRange}>
                <FormGroup label="From (local time)" labelFor={id + '-from'}>
                    <InputGroup id={id + '-from'} type="datetime-local" required value={fromInput} onChange={event => setInputs([event.target.value, toInput])}/>
                </FormGroup>
                <FormGroup label="To (local time)" labelFor={id + '-to'}>
                    <InputGroup id={id + '-to'} type="datetime-local" required value={toInput} onChange={event => setInputs([fromInput, event.target.value])}/>
                </FormGroup>
                <Button type="submit" text="Apply range"/>
            </form>}
            {rangeError && <Callout intent="warning" role="alert">{rangeError}</Callout>}
            {current?.error && <Callout intent="warning" role="alert">{current.error} {data && 'Showing the last successful query.'}</Callout>}
            {enabled && !data && (!current || current.loading) && <p role="status">Loading runtime metrics…</p>}
            {data && <>
                <dl className={styles['metrics-overview']}>
                    <div><dt>Latest CPU</dt><dd>{formatValue(latest?.cpu, '%')}</dd></div>
                    <div><dt>Latest working set <MetricInfo label="latest working set"
                        description="Physical RAM occupied by the plugin’s worker at the latest sample in this time range."/></dt>
                        <dd>{formatValue(latest?.working, 'MiB')}</dd></div>
                    <div><dt>Samples in range <MetricInfo label="samples in range"
                        description="Number of recorded measurements shown for this time range. Older data and longer ranges may contain fewer samples per minute."/></dt>
                        <dd>{numberFormat.format(samples.length)}</dd></div>
                </dl>
                <p className={styles['metrics-metadata']}>
                    {latest ? `Latest sample ${dateTime.format(latest.date)}` : 'No samples in the selected range'}
                    {' · '}{preset === 'custom' ? 'Fixed range' : 'Refreshes every 5 seconds'}
                    {' · '}Last checked {checkTime.format(data.refreshedAt)}
                </p>
                {active && preset !== 'custom' && latest && data.to - latest.date >= 25_000
                    && <p className="bp6-text-muted">No recent sample from the active plugin.</p>}
                {active && preset !== 'custom' && latest?.started > 0 && Number.isFinite(latest.started)
                    && data.to - latest.date < 25_000 && <p className={styles['metrics-metadata']}>Worker started {dateTime.format(latest.started)}</p>}
                {fields.length ? <>
                    <p className="bp6-text-muted">{group.description} Older data and longer ranges may be sampled less frequently.</p>
                    <div className={styles['metrics-chart']} aria-label={`${group.label} over the selected time range`}>
                        <ResponsiveContainer width="100%" height={250}>
                            <LineChart data={chart} margin={{top: 10, right: 14, left: 8, bottom: 0}}>
                                <CartesianGrid strokeDasharray="3 4" vertical={false} opacity={0.35}/>
                                <XAxis dataKey="date" type="number" scale="time" domain={[data.from, data.to]}
                                    tickFormatter={value => (data.to - data.from >= 24 * 60 * MINUTE ? shortDate : clockTime).format(value)}
                                    minTickGap={30}/>
                                <YAxis domain={[0, 'auto']} width={44} tickFormatter={value => numberFormat.format(value)}/>
                                <Tooltip labelFormatter={value => dateTime.format(value)} formatter={value => formatValue(value, group.unit)}/>
                                {fields.length > 1 && <Legend/>}
                                {fields.map(field => <Line key={field.key} dataKey={field.key} name={field.label}
                                    stroke={field.color} strokeDasharray={field.dash} strokeWidth={2} isAnimationActive={false}
                                    dot={field.count === 1} connectNulls={false}/>)}
                            </LineChart>
                        </ResponsiveContainer>
                    </div>
                    <table className={styles['metrics-table']}>
                        <caption>{group.label} · {group.unit}</caption>
                        <thead><tr><th scope="col">Measure</th><th scope="col">Latest</th>
                            <th scope="col" title="95th percentile of returned samples, shown for at least 20 samples">Sampled P95</th>
                            <th scope="col">Sampled max</th></tr></thead>
                        <tbody>{fields.map(field => <tr key={field.key}>
                            <th scope="row">{field.label}</th>
                            <td>{formatValue(latest[field.key], group.unit)}</td>
                            <td>{formatValue(field.p95, group.unit)}</td>
                            <td>{formatValue(field.max, group.unit)}</td>
                        </tr>)}</tbody>
                    </table>
                </> : <p className="bp6-text-muted">{samples.length ? 'This measure is unavailable for the selected samples.' :
                    active ? 'Wait for the first sample or choose another time range.' : 'Choose an earlier range to view samples from when the plugin was active.'}</p>}
            </>}
        </section>
    </Card>;
}
