import React from 'react';
import {render, screen} from '@testing-library/react';
import {FdoEmptyState} from '../../../src/components/common/FdoSections';
import {ModelPicker} from '../../../src/components/editor/AssistantFlow';

test('an empty assistant picker does not offer a fake option or steal focus', () => {
    const choose = jest.fn();
    const {rerender} = render(<ModelPicker assistants={[]} choose={choose}/>);
    expect(screen.getByRole('group', {name: 'No coding assistants'})).toHaveAttribute('data-empty', 'select');
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('option')).toBeNull();
    const assistant = {id: 'local', name: 'Local', model: 'Example'};
    rerender(<ModelPicker assistants={[assistant]} assistant={assistant} choose={choose}/>);
    expect(screen.getByRole('combobox', {name: 'Task assistant'})).toHaveValue('local');
    expect(screen.queryByText('No coding assistants')).toBeNull();
    expect(choose).not.toHaveBeenCalled();
});

test('each state has its own accessible label and static copy stays silent', () => {
    const variants = ['block', 'list', 'search', 'setup'];
    render(<>{variants.map(variant => <FdoEmptyState key={variant} variant={variant}
        title={variant} description="Help"/>)}</>);
    const labels = variants.map(variant => screen.getByRole('group', {name: variant}).getAttribute('aria-labelledby'));
    expect(new Set(labels).size).toBe(variants.length);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
});
