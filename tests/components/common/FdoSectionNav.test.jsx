import React, {useState} from 'react';
import {act, fireEvent, render, screen} from '@testing-library/react';
import {FdoSectionNav} from '../../../src/components/common/FdoSectionNav';

const items = ['Conversation', 'Review', 'Checks', 'Activity'].map(label => ({label}));
const button = name => screen.getByRole('button', {name});
const savedObserver = window.ResizeObserver;
let width, resize;

function Sections({utilities}) {
    const [value, setValue] = useState('Conversation');
    return <>
        <FdoSectionNav label="Sections" items={items} value={value} utilities={utilities} onChange={setValue}/>
        <input aria-label="Draft"/>
    </>;
}

beforeEach(() => {
    width = 245;
    jest.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(() => width);
    jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function () {
        return {width: this.dataset.label === 'More' ? 56 : 90};
    });
    window.ResizeObserver = class {
        constructor(measure) { resize = next => act(() => { width = next; measure(); }); }
        observe() {}
        disconnect() {}
    };
});
afterEach(() => {
    jest.restoreAllMocks();
    window.ResizeObserver = savedObserver;
});

test('the section chosen from More receives focus in the row, including utilities', () => {
    render(<Sections utilities={[{label: 'Settings'}, {label: 'Memory'}]}/>);
    const more = button('More');
    more.focus();
    fireEvent.keyDown(more, {key: 'ArrowDown'});
    expect(button('Checks')).toHaveFocus();
    fireEvent.click(button('Checks'));
    expect(more).toHaveAttribute('aria-expanded', 'false');
    expect(button('Checks')).toHaveFocus();
    expect(button('Checks')).toHaveAttribute('aria-current', 'page');
    fireEvent.click(more);
    fireEvent.click(button('Settings'));
    expect(button('Settings')).toHaveFocus();
    expect(button('Settings')).toHaveAttribute('aria-current', 'page');
});

test('resize transfers focus only if its button moves into or out of More', () => {
    render(<Sections/>);
    button('Review').focus();
    resize(165);
    const more = button('More');
    expect(more).toHaveFocus();
    fireEvent.keyDown(more, {key: 'ArrowUp'});
    expect(button('Activity')).toHaveFocus();
    resize(245);
    expect(button('Activity')).toHaveFocus();
    resize(400);
    expect(screen.queryByRole('button', {name: 'More'})).toBeNull();
    expect(button('Activity')).toHaveFocus();
    expect(button('Conversation')).toHaveAttribute('aria-current', 'page');
    const draft = screen.getByRole('textbox');
    draft.focus();
    resize(165);
    expect(draft).toHaveFocus();
});

test('More preserves assistive technology chords and returns to the trigger on Escape', () => {
    render(<Sections/>);
    const more = button('More');
    more.focus();
    expect(fireEvent.keyDown(more, {key: 'ArrowDown', ctrlKey: true, altKey: true})).toBe(true);
    expect(more).toHaveAttribute('aria-expanded', 'false');
    fireEvent.keyDown(more, {key: 'ArrowDown'});
    const checks = button('Checks');
    expect(fireEvent.keyDown(checks, {key: 'End', isComposing: true})).toBe(true);
    expect(checks).toHaveFocus();
    fireEvent.keyDown(checks, {key: 'End'});
    expect(button('Activity')).toHaveFocus();
    fireEvent.keyDown(button('Activity'), {key: 'Escape'});
    expect(more).toHaveFocus();
    expect(more).toHaveAttribute('aria-expanded', 'false');
});

test('a live attention update keeps the focused option in an open More panel', () => {
    const renderNav = entries => <FdoSectionNav label="Sections" value="Conversation" items={entries} onChange={jest.fn()}/>;
    const {rerender} = render(renderNav(items));
    fireEvent.click(button('More'));
    const checks = button('Checks');
    expect(checks).toHaveFocus();
    rerender(renderNav(items.map(item => ({...item, attention: item.label === 'Review'}))));
    expect(button('More')).toHaveAttribute('aria-expanded', 'true');
    expect(checks).toHaveFocus();
});
