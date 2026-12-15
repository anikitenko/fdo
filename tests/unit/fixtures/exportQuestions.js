export const exportQuestions = [
    {
        question: 'Which clipboard behavior should the registry build provide? The current Copy buttons use `requestPrivilegedAction`, while the registry permits only `UI_MESSAGE` for iframe requests. The supplied code identifies no registered clipboard handler.',
        options: [
            'Keep both Copy buttons. Select the draft or report text and prompt the user to press Ctrl+C or ⌘C. This fits the requested `/view.ts` scope.',
            'Preserve one-click copying. Expand the repair scope to include the plugin backend so its clipboard support can be checked and wired through `UI_MESSAGE` if supported.',
            'Remove both Copy buttons from the registry UI and retain ordinary text selection.',
        ],
    },
    {
        question: 'Which editor behavior should the registry build provide? The current Ace initialization uses `window.ace`, which the supplied publishing policy excludes.',
        options: [
            'Use the existing textarea fallback for the registry build. Draft editing, import, review and save can continue, with plain-text editing in place of Ace syntax highlighting.',
            'Require Ace and keep ZIP export pending until a registry-supported Ace integration is verified.',
            'Produce a partial patch for the other diagnostics and leave the Ace finding explicitly unresolved.',
        ],
    },
];

export const preamble = 'I’ll check the available MCP tools for SDK evidence on clipboard writes and Ace, since those two findings affect user-visible behavior.';
