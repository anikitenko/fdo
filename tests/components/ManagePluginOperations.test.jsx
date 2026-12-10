import React from 'react';
import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import PluginDangerZone from '../../src/components/plugin/PluginDangerZone';
import PluginRuntimeMetrics from '../../src/components/plugin/PluginRuntimeMetrics';

jest.mock('recharts', () => ({ResponsiveContainer: () => null}));

test('metrics use Electron units, preserve missing values, and report actual zero', async () => {
    const now = Date.now();
    window.electron.system.getPluginMetric = jest.fn().mockResolvedValue([
        {date: now - 1000, metric: {cpu: {percentCPUUsage: 8.5}, memory: {workingSetSize: 128 * 1024, peakWorkingSetSize: 160 * 1024}}},
        {date: now - 1, metric: {cpu: {percentCPUUsage: 0}, memory: {workingSetSize: 96 * 1024}}},
    ]);
    render(<PluginRuntimeMetrics pluginId="fixture" active/>);
    const cpu = await screen.findByRole('table', {name: /CPU utilization/});
    expect(within(cpu).getByRole('row', {name: 'CPU usage 0% — 8.5%'})).toBeVisible();
    fireEvent.change(screen.getByLabelText('Metric'), {target: {value: 'memory'}});
    const memory = screen.getByRole('table', {name: /Memory/});
    expect(within(memory).getByRole('row', {name: 'Working set 96 MiB — 128 MiB'})).toBeVisible();
    expect(within(memory).getByRole('row', {name: 'Peak working set — — 160 MiB'})).toBeVisible();
    expect(within(memory).queryByText('Private memory')).toBeNull();
});

test('a fixed range ignores an older live response and can recover from a read error', async () => {
    let finishLive;
    const fetch = jest.fn()
        .mockImplementationOnce(() => new Promise(resolve => {finishLive = resolve;}))
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce([]);
    window.electron.system.getPluginMetric = fetch;
    render(<PluginRuntimeMetrics pluginId="fixture" active={false}/>);
    fireEvent.change(screen.getByLabelText('Time range'), {target: {value: 'custom'}});
    fireEvent.change(screen.getByLabelText('From (local time)'), {target: {value: '2026-10-01T10:00'}});
    fireEvent.change(screen.getByLabelText('To (local time)'), {target: {value: '2026-10-01T11:00'}});
    fireEvent.click(screen.getByRole('button', {name: 'Apply range'}));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load runtime metrics.');
    await act(async () => finishLive([{date: Date.now(), metric: {cpu: {percentCPUUsage: 99}}}]));
    expect(screen.getByRole('alert')).toBeVisible();
    fireEvent.click(screen.getByRole('button', {name: 'Refresh'}));
    expect(await screen.findByText(/No samples in the selected range/)).toBeVisible();
    expect(fetch.mock.lastCall).toEqual(['fixture', new Date('2026-10-01T10:00').getTime(), new Date('2026-10-01T11:00').getTime()]);
});

test('uninstall requires the plugin name and leaves the action retryable on failure', async () => {
    let rejectRemoval;
    const remove = jest.fn().mockImplementationOnce(() => new Promise((_, reject) => {rejectRemoval = reject;}))
        .mockResolvedValueOnce({success: true});
    window.electron.plugin.remove = remove;
    const onRemoved = jest.fn();
    const plugin = {id: 'fixture', metadata: {name: 'Example Plugin'}};
    render(<PluginDangerZone plugin={plugin} onRemoved={onRemoved}/>);
    fireEvent.click(screen.getByRole('button', {name: 'Remove plugin', exact: true}));
    const dialog = screen.getByRole('dialog', {name: 'Remove Example Plugin?'});
    const submit = within(dialog).getByRole('button', {name: 'Permanently remove plugin'});
    expect(submit).toBeDisabled();
    fireEvent.change(within(dialog).getByRole('textbox'), {target: {value: 'Example Plugin'}});
    fireEvent.click(submit);
    expect(within(dialog).getByRole('button', {name: 'Cancel'})).toBeDisabled();
    expect(onRemoved).not.toHaveBeenCalled();
    await act(async () => rejectRemoval(new Error('Permission denied')));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Permission denied');
    expect(onRemoved).not.toHaveBeenCalled();
    fireEvent.click(submit);
    await waitFor(() => expect(onRemoved).toHaveBeenCalledWith(plugin));
    expect(remove.mock.calls).toEqual([['fixture'], ['fixture']]);
});

test('GitOps-managed plugins explain where removal is authorized', () => {
    render(<PluginDangerZone plugin={{id: 'fixture', gitops: {declaredId: 'example'}}} onRemoved={jest.fn()}/>);
    expect(screen.getByRole('button', {name: 'Remove plugin', exact: true})).toBeDisabled();
    expect(screen.getByText(/collection manifest/)).toBeVisible();
});
