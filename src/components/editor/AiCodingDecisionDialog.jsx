import CandidateReport from './CandidateReport';
import {answerPaths} from '../../utils/ai/generation/repairDecision';
import React, {useEffect, useRef, useState} from 'react';
import {Button, Callout, Dialog, Icon, TextArea} from '@blueprintjs/core';
import {FileProgress} from '../ai/AiCodingProgress';
import * as styles from './AiCodingAgentPanel.module.css';

export default function AiCodingDecisionDialog({decision, generation, onAnswer, onStop}) {
    const {questions} = decision;
    const [answers, setAnswers] = useState(() => questions.map(() => ''));
    const [index, setIndex] = useState(0);
    const [custom, setCustom] = useState('');
    const [error, setError] = useState('');
    const [sending, setSending] = useState(false);
    const busy = useRef(false);
    const field = useRef(null);
    const heading = useRef(null);
    const current = questions[index];
    const customKey = (current?.options.length || 0) + 1;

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

    useEffect(() => {
        heading.current?.focus();
        if (!current) return;
        function shortcut(event) {
            if (decision.memoryConsent || event.ctrlKey || event.metaKey || event.altKey || event.isComposing ||
                event.target === field.current || !/^[1-9]$/.test(event.key) || Number(event.key) > customKey) return;
            event.preventDefault();
            event.stopPropagation();
            if (event.repeat) return;
            if (Number(event.key) === customKey) field.current?.focus();
            else choose(current.options[Number(event.key) - 1]);
        }
        window.addEventListener('keydown', shortcut, true);
        return () => window.removeEventListener('keydown', shortcut, true);
    }, [current, answers, customKey]);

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

    return (
        <Dialog isOpen className={styles['decision-dialog']} aria-labelledby="decision-title"
            onClose={onStop} canEscapeKeyClose={!sending} canOutsideClickClose={false} isCloseButtonShown={false}>
            <header className={styles['decision-header']}>
                <span className={styles['decision-icon']}><Icon icon={current ? 'chat' : 'tick-circle'} size={18}/></span>
                <div><strong id="decision-title">{decision.memoryConsent?.conflict ? 'Reconsider saved decision' :
                    decision.memoryConsent?.library ? 'Share a library lesson?' :
                    decision.memoryConsent?.preference ? 'Share a shortcut preference?' : decision.memoryConsent ? 'Share a repair reference?' : current ? 'Developer input' : 'Review your answers'}</strong>
                    <div>{decision.memoryConsent?.conflict ? 'The saved choice stays local.' :
                        decision.memoryConsent?.library ? 'Only for this dispatch. Withdrawal cannot recall a sent excerpt.' : decision.memoryConsent ? 'Only for this request and its retries on this assistant.' : current ? 'The assistant is waiting for your answers.' : 'The assistant will continue once you submit.'}</div>
                </div>
                <span aria-live="polite">{current ? `Question ${index + 1} of ${questions.length}` : `${answers.length} answered`}</span>
            </header>
            {generation && <div className={styles['decision-files']}><FileProgress generation={generation}/></div>}
            <div className={styles['decision-progress']} aria-hidden="true">
                {answers.map((value, i) => <span key={i} data-state={i === index ? 'current' : value ? 'done' : 'pending'}/>)}
            </div>
            <div className={styles['decision-body']}>
                {current ? <>
                    <h4 ref={heading} tabIndex={-1}>{current.question}</h4>
                    {decision.memoryConsent && <Callout>
                        <strong>{decision.memoryConsent.destination}</strong>
                        <p>{decision.memoryConsent.excerpt}</p>
                        <small>{!decision.memoryConsent.conflict && 'Matched on '}{decision.memoryConsent.reason}.</small>
                    </Callout>}
                    {decision.comparison && <CandidateReport report={decision.comparison}/>}
                    {current.options.map((option, i) => (
                        <button key={option} type="button" disabled={sending} className={styles['decision-option']}
                            onClick={() => choose(option)}>
                            <kbd>{i + 1}</kbd><span>{option}
                                {scopeLabel(option)}
                            </span>
                        </button>
                    ))}
                    {!decision.comparison && !decision.memoryConsent && <div className={styles['decision-custom']}>
                        <button type="button" aria-label="Focus custom answer" onClick={() => field.current?.focus()}><kbd>{customKey}</kbd></button>
                        <TextArea fill rows={2} placeholder="Your answer..." aria-label="Your answer"
                            inputRef={field} disabled={sending} maxLength={4000} value={custom} onChange={event => setCustom(event.target.value)}
                            onKeyDown={event => {
                                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                                    event.preventDefault();
                                    event.stopPropagation();
                                    choose(custom);
                                }
                            }}/>
                        <Button icon="arrow-right" aria-label="Use your answer" disabled={sending || !custom.trim()} onClick={() => choose(custom)}/>
                    </div>}
                    {scopeLabel(custom)}
                </> : <div ref={heading} tabIndex={-1} aria-label="Answer summary">
                    {questions.map(({question, options}, i) => (
                        <div className={styles['decision-summary']} key={i}>
                            <kbd>{i + 1}</kbd>
                            <div><strong>{question}</strong><div>{answers[i]}</div></div>
                            <Button minimal disabled={sending} onClick={() => {
                                setCustom(options.includes(answers[i]) ? '' : answers[i]);
                                setIndex(i);
                                setError('');
                            }}>Edit</Button>
                        </div>
                    ))}
                </div>}
                {error && <Callout intent="danger" role="alert">{error}</Callout>}
            </div>
            <div className={styles['decision-actions']}>
                    {current && !decision.comparison && !decision.memoryConsent && <span>{current.options.length ? 'Press 1–' + customKey : 'Press 1 to type'} · Enter to use your own answer</span>}
                    <Button onClick={onStop} disabled={sending}>Cancel</Button>
                    {!current && <Button intent="primary" loading={sending} onClick={() => submit(answers)}>Submit answers</Button>}
            </div>
        </Dialog>
    );
}
