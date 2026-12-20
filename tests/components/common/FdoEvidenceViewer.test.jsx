import React from 'react';
import {render, screen, fireEvent} from '@testing-library/react';
import {FdoEvidenceViewer} from '../../../src/components/common/FdoEvidenceViewer';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const screenshot = {
    evidence: {
        id: '11111111-1111-4111-8111-111111111111',
        kind: 'screenshot',
        snapshot: true,
        status: 'available',
        description: 'Calculator showing 0.30000000000000004',
        input: '0.1 + 0.2',
        observed: '0.30000000000000004',
        expected: '0.3',
    },
    preview: {
        mediaType: 'image/png',
        imageBase64: PNG,
        description: 'Calculator showing 0.30000000000000004',
        accessibleText: 'Calculator showing 0.30000000000000004',
    },
};

test('renders labeled comparison values, accessible screenshot text and explicit actions', () => {
    const onRemove = jest.fn();
    const onReplace = jest.fn();
    render(<FdoEvidenceViewer items={[screenshot]} comparison={screenshot.evidence}
        sharePreview={{preview: [{id: screenshot.evidence.id, included: false}]}}
        onRemove={onRemove} onReplace={onReplace}/>);
    expect(screen.getAllByRole('heading', {name: 'Input'}).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('heading', {name: 'Observed'}).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('heading', {name: 'Expected'}).length).toBeGreaterThan(0);
    expect(screen.getByAltText('Calculator showing 0.30000000000000004')).toBeInTheDocument();
    expect(screen.getByText('Excluded. Evidence stays local.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Remove'}));
    fireEvent.click(screen.getByRole('button', {name: 'Replace'}));
    expect(onRemove).toHaveBeenCalled();
    expect(onReplace).toHaveBeenCalled();
    expect(screen.getByText('Local preview does not send a provider request.')).toBeInTheDocument();
});

test('stacks comparison cells through the narrow layout class and expands excerpts', () => {
    render(<FdoEvidenceViewer items={[{
        evidence: {
            id: '22222222-2222-4222-8222-222222222222',
            kind: 'diagnostic', snapshot: true, status: 'available',
            excerpt: 'long excerpt '.repeat(40),
        },
        preview: {text: 'long excerpt '.repeat(40), excerpt: 'long excerpt '.repeat(40)},
    }]} comparison={{input: 'a', observed: 'b', expected: 'c'}}/>);
    expect(document.querySelector('[data-fdo-evidence-comparison]')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name: 'Evidence excerpt'}));
    expect(screen.getByText(/long excerpt/)).toBeVisible();
});

test('offers relink or omit for moved evidence and a visible choice for changed content', () => {
    const onRelink = jest.fn();
    const onOmit = jest.fn();
    const onAcceptNewer = jest.fn();
    const {rerender} = render(<FdoEvidenceViewer items={[{
        evidence: {id: '33333333-3333-4333-8333-333333333333', kind: 'file_range', snapshot: false, status: 'moved'},
        preview: {text: 'stored'},
    }]} onRelink={onRelink} onOmit={onOmit}/>);
    expect(screen.getByText(/source moved/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Relink path'), {target: {value: 'src/index.ts'}});
    fireEvent.click(screen.getByRole('button', {name: 'Relink'}));
    fireEvent.click(screen.getByRole('button', {name: 'Omit'}));
    expect(onRelink).toHaveBeenCalledWith(expect.objectContaining({status: 'moved'}), 'src/index.ts');
    expect(onOmit).toHaveBeenCalled();

    rerender(<FdoEvidenceViewer items={[{
        evidence: {id: '33333333-3333-4333-8333-333333333333', kind: 'file_range', snapshot: false, status: 'changed'},
        preview: {text: 'stored'},
        live: {newerPreview: {text: 'newer'}},
    }]} onAcceptNewer={onAcceptNewer} onOmit={onOmit}/>);
    expect(screen.getByText(/live source changed/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Use newer content'}));
    expect(onAcceptNewer).toHaveBeenCalled();
});

test('shows a storage failure without dropping the surrounding report', () => {
    render(<FdoEvidenceViewer items={[]} error="The evidence could not be saved. Previous data was kept and the editable report is unchanged."/>);
    expect(screen.getByRole('alert')).toHaveTextContent('editable report is unchanged');
    expect(screen.getByText('No evidence is attached.')).toBeInTheDocument();
});
