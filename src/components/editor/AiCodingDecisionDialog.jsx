import {AssistantInput} from './AssistantInput';
import {FdoKeyboardShortcut} from '../common/FdoControls';
import {FdoDialog, FdoNotification} from '../common/FdoFeedback';
import CandidateReport from './CandidateReport';
import {answerPaths} from '../../utils/ai/generation/repairDecision';
import React, {useCallback, useRef, useState} from 'react';
import {Button, Icon, TextArea} from '@blueprintjs/core';
import {FdoMessageBubble} from '../common/FdoMessageBubble';
import {FileProgress} from '../ai/AiCodingProgress';
import * as styles from './AiCodingAgentPanel.module.css';

export default function AiCodingDecisionDialog({decision, generation, onAnswer, onStop, visible = true, eventDocument = document}) {
    const {questions, comparison} = decision;
    const [selection, select] = useState('');
    const chosen = comparison?.candidates.findIndex(item => selection === 'Use ' + item.name && !item.errors.length);
    const comparing = !!comparison;
    const [answers, setAnswers] = useState(() => questions.map(() => ''));
    const [index, setIndex] = useState(0);
    const [custom, setCustom] = useState('');
    const [error, setError] = useState('');
    const [sending, setSending] = useState(false);
    const busy = useRef(false);
    const field = useRef(null);
    const current = questions[index];
    const customKey = (current?.options.length || 0) + 1;
    const numbered = !!current && !comparing && !decision.memoryConsent;
    // A portal can attach after the parent commits. Focus only this question
    // when it appears or moves to another document, never on draft edits.
    const focusQuestion = useCallback(node => {
        if (node?.ownerDocument === eventDocument) node.focus();
    }, [eventDocument, index]);

    function scopeLabel(value) {
        const paths = answerPaths(current, value.trim());
        return paths.length ? <strong style={{display:'block'}}>Also repairs {paths.join(', ')}</strong> : null;
    }

    function choose(value) {
        if (busy.current || !value.trim()) return;
        const next = [...answers];
        next[index] = value.trim();
        if (questions.length === 1) {
            void submit(next);
            return;
        }
        setAnswers(next);
        setCustom('');
        setIndex(next.indexOf(''));
    }

    function shortcut(event) {
        if (!numbered || sending || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
            event.nativeEvent.isComposing || event.keyCode === 229 || event.target !== eventDocument.activeElement ||
            event.target === field.current || !/^[1-9]$/.test(event.key) || Number(event.key) > customKey) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) return;
        if (Number(event.key) === customKey) field.current?.focus();
        else choose(current.options[Number(event.key) - 1]);
    }

    async function submit(values) {
        if (busy.current || values.some(answer => !answer)) return;
        busy.current = true;
        setSending(true);
        setError('');
        try {
            await onAnswer(values);
        } catch (failure) {
            setError(failure.message || 'Could not submit your answers. Please try again.');
            busy.current = false;
            setSending(false);
        }
    }

    // Retain the answers and unfinished text while the user works elsewhere.
    if (!visible) return null;
    return (
        <FdoDialog isOpen className={[styles['decision-dialog'], comparing && styles.comparison].filter(Boolean).join(' ')} aria-labelledby="decision-title"
            onClose={onStop} canEscapeKeyClose={!sending} canOutsideClickClose={false} isCloseButtonShown={false}>
            <header className={styles['decision-header']}>
                <span className={styles['decision-icon']}><Icon icon={comparing ? 'git-branch' : current ? 'chat' : 'tick-circle'} size={18}/></span>
                <div><strong id="decision-title">{comparing ? comparison.reviewer ? 'Reviewer feedback' : 'Compare candidates' :
                    decision.memoryConsent?.conflict ? 'Reconsider saved decision' :
                    decision.memoryConsent?.library ? 'Share a library lesson?' :
                    decision.memoryConsent?.preference ? 'Share a shortcut preference?' : decision.memoryConsent ? 'Share a repair reference?' : current ? 'Developer input' : 'Review your answers'}</strong>
                    <div>{comparing ? 'Select a complete proposal. FDO will check it again before use.' :
                        decision.memoryConsent?.conflict ? 'The saved choice stays local.' :
                        decision.memoryConsent?.library ? 'Only for this dispatch. Withdrawal cannot recall a sent excerpt.' : decision.memoryConsent ? 'Only for this request and its retries on this assistant.' : current ? 'The assistant is waiting for your answers.' : 'The assistant will continue once you submit.'}</div>
                </div>
                <span aria-live="polite">{comparing ? 'Approval needed' : current ? `Question ${index + 1} of ${questions.length}` : `${answers.length} answered`}</span>
            </header>
            {!comparing && generation && <div className={styles['decision-files']}><FileProgress generation={generation}/></div>}
            {!comparing && !decision.memoryConsent && <div className={styles['decision-progress']} aria-hidden="true">
                {answers.map((value, i) => <span key={i} data-state={i === index ? 'current' : value ? 'done' : 'pending'}/>)}
            </div>}
            <div className={styles['decision-body']} onKeyDown={shortcut}>
                {current ? <>
                    <h4 ref={focusQuestion} tabIndex={-1}>{current.question}</h4>
                    {decision.memoryConsent && <section className={styles['decision-reference']} aria-label="Reference preview">
                        <strong>{decision.memoryConsent.destination}</strong>
                        <p>{decision.memoryConsent.excerpt}</p>
                        {decision.memoryConsent.reason && <small>
                            {!decision.memoryConsent.conflict && !decision.memoryConsent.library && 'Matched on '}
                            {decision.memoryConsent.reason}.
                        </small>}
                    </section>}
                    {comparing && <CandidateReport report={comparison} options={current.options} selected={selection}
                        onSelect={select} busy={sending}/>}
                    {!comparing && current.options.map((option, i) => (
                        <button key={option} type="button" disabled={sending} className={styles['decision-option']}
                            onClick={() => choose(option)}>
                            {numbered && i < 9 && <FdoKeyboardShortcut>{i + 1}</FdoKeyboardShortcut>}<span>{option}
                                {scopeLabel(option)}
                            </span>
                        </button>
                    ))}
                    {numbered && <div className={styles['decision-custom']}>
                        {customKey <= 9 && <button type="button" aria-label="Focus custom answer" disabled={sending}
                            onClick={() => field.current?.focus()}><FdoKeyboardShortcut>{customKey}</FdoKeyboardShortcut></button>}
                        <AssistantInput as={TextArea} fill rows={2} placeholder="Your answer..." aria-label="Your answer"
                            inputRef={field} disabled={sending} maxLength={4000} value={custom} onChange={event => setCustom(event.target.value)}
                            onKeyDown={event => {
                                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                                    event.preventDefault();
                                    event.stopPropagation();
                                    if (!event.repeat) choose(custom);
                                }
                            }}/>
                        <Button icon="arrow-right" aria-label="Use your answer" disabled={sending || !custom.trim()} onClick={() => choose(custom)}/>
                    </div>}
                    {scopeLabel(custom)}
                </> : <div ref={focusQuestion} tabIndex={-1} role="group" aria-label="Answer summary">
                    {questions.map(({question, options}, i) => (
                        <div className={styles['decision-summary']} key={i}>
                            <FdoMessageBubble speaker="assistant" compact label={`Question ${i + 1}`}>
                                {question}
                            </FdoMessageBubble>
                            <FdoMessageBubble speaker="user" compact label="Your answer" detail={
                                <Button minimal size="small" disabled={sending} aria-label={`Edit answer ${i + 1}`} onClick={() => {
                                    setCustom(options.includes(answers[i]) ? '' : answers[i]);
                                    setIndex(i);
                                    setError('');
                                }}>Edit</Button>
                            }>{answers[i]}</FdoMessageBubble>
                        </div>
                    ))}
                </div>}
                {error && <FdoNotification intent="danger">{error}</FdoNotification>}
            </div>
            <div className={styles['decision-actions']}>
                    {numbered && <span>{current.options.length ? 'Press 1–' + Math.min(9, customKey) : 'Press 1 to type'} · Enter to use your own answer</span>}
                    {comparing && current && current.options.includes('Keep workspace unchanged') &&
                        <Button onClick={() => choose('Keep workspace unchanged')} disabled={sending}>Keep workspace unchanged</Button>}
                    <Button onClick={onStop} disabled={sending}>Cancel</Button>
                    {comparing && current && <Button intent="primary" icon="tick-circle" loading={sending}
                        disabled={chosen < 0 || !current.options.includes(selection) || sending}
                        onClick={() => choose(selection)}>
                        {chosen >= 0 ? 'Recheck & use ' + String.fromCharCode(65 + chosen) : 'Recheck proposal'}
                    </Button>}
                    {!current && <Button intent="primary" loading={sending} onClick={() => submit(answers)}>Submit answers</Button>}
            </div>
        </FdoDialog>
    );
}
