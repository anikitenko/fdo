import React, {useState} from 'react';
import {FdoButton} from '../common/FdoControls';
import {FdoField} from '../common/FdoField';
import {AssistantInput} from './AssistantInput';
import {answerPaths} from '../../utils/ai/generation/repairDecision';
import * as styles from './PluginIssueRepairTask.module.css';

export default function LinkedRepairQuestion({run, onAnswer}) {
    const pending = run.waitingDecision;
    const index = run.decisionDraft?.answers.length || 0;
    const id = pending?.questionIds?.[index];
    return <Question key={JSON.stringify([run.attemptId, pending?.decisionId, index])}
        question={run.pendingQuestion} index={index} count={pending?.questions.length || 1}
        collected={run.decisionDraft?.answers} questions={pending?.questions} onSubmit={(answer, paths) =>
            onAnswer(answer, {id, decisionId:pending?.decisionId, paths})}/>;
}

function Question({question, index, count, collected, questions, onSubmit}) {
    const [value, setValue] = useState('');
    const [approved, setApproved] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const answer = value.trim();
    const paths = answerPaths(question, answer);
    const choose = text => {
        setValue(text);
        setApproved(false);
        setError('');
    };
    const submit = async () => {
        setBusy(true);
        try {
            const result = await onSubmit(answer, paths);
            if (!result?.ok) setError(result?.error || 'Could not save your answer. Review the question and retry.');
        } catch (failure) {
            setError(failure.message);
        } finally { setBusy(false); }
    };
    return <div className={styles.question} role="group" aria-label="Repair decision">
        {collected?.map((text, i) => <small key={i}>{questions[i].question} <strong>{text}</strong></small>)}
        <strong aria-live="polite">{count > 1 && `Question ${index + 1} of ${count} · `}{question.question}</strong>
        {question.options.map(option => <FdoButton key={option} aria-pressed={answer === option}
            disabled={busy} onClick={() => choose(option)}>{option}</FdoButton>)}
        <FdoField label="Your answer" error={error}>
            <AssistantInput as="textarea" rows={2} maxLength={4000} disabled={busy}
                value={value} onChange={event => choose(event.target.value)}/>
        </FdoField>
        {!!paths.length && <label>
            <input type="checkbox" checked={approved} disabled={busy} onChange={event => setApproved(event.target.checked)}/>
            Also allow repairs to {paths.join(', ')}
        </label>}
        <FdoButton primary loading={busy} disabled={!answer || (!!paths.length && !approved)} onClick={submit}>
            {index + 1 < count ? 'Next question' : count > 1 ? 'Submit answers' : 'Submit answer'}
        </FdoButton>
    </div>;
}
