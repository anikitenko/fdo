import {DOM} from '@anikitenko/fdo-sdk';
import styles from './styles.css';
import {escapeText} from './text';

export function Render(name: string): string {
    const dom = new DOM();
    const classFor = (key: string) => dom.createClassFromStyle(styles[key]);
    const title = dom.createElement('h1', {}, escapeText(name));
    const intro = dom.createElement('p', {class: classFor('muted')}, 'Demo mode · No network requests or credentials. Choose an environment and load sample service status.');
    const input = dom.createElement('label', {for: 'environment'}, 'Environment') + dom.createElement('select', {id: 'environment', 'data-role': 'environment'}, dom.createElement('option', {value: 'staging'}, 'Staging') + dom.createElement('option', {value: 'production'}, 'Production'));
    const button = dom.createElement('button', {type: 'button', 'data-role': 'run', class: classFor('button')}, 'Load services');
    const result = dom.createElement('pre', {'data-role': 'result', role: 'status', 'aria-live': 'polite', class: classFor('result')}, 'Choose an environment, then load demo services.');
    const content = dom.createElement('section', {class: classFor('panel')}, input + button + result);
    return dom.renderHTML(dom.createElement('main', {class: classFor('shell')}, title + intro + content));
}
