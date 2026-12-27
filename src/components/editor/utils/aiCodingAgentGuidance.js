import {isDocumentationLookupPrompt, isNewPluginCreationRequest, isQuestionLikeAiCodingPrompt} from "./aiCodingAgentRouting.js";
import {isWorkspaceQualityReviewPrompt} from "./aiCodingAgentReview.js";

export function isInformationalOnlyPrompt(prompt = "") {
    if (isDocumentationLookupPrompt(prompt)) return true;
    const normalizedPrompt = String(prompt || "").trim().toLowerCase();
    const hasExplicitChangeIntent = /\b(create|build|generate|implement|scaffold|add|edit|refactor|rewrite|update|fix|patch|replace|modify|apply|proceed|continue|make|change|rename|set|use|choose|pick)\b/.test(normalizedPrompt);
    const hasScaffoldIntent = /\bplugin\s+like\b/.test(normalizedPrompt)
        || /\bi\s+want\s+(?:a|an)\s+plugin\b/.test(normalizedPrompt);
    const informationalVerificationIntent =
        /\b(confirm|confirmation|verify|verification|check|checkout|check out|validate|explain|clarify|show|view|read)\b/.test(normalizedPrompt)
        || /\b(is|does|can)\b.+\b(work|working|correct|correctly|logged|logging)\b/.test(normalizedPrompt)
        || /\b(log|logs|stderr|stdout|trace)\b/.test(normalizedPrompt)
        || /\bwhy\b/.test(normalizedPrompt)
        || /\bwhat\b.+\bmean|means|difference\b/.test(normalizedPrompt);

    return informationalVerificationIntent && !hasExplicitChangeIntent && !hasScaffoldIntent;
}

export function buildSelectionGuidance({
    action = "",
    effectiveAction = "",
    prompt = "",
    selectedCode = "",
    currentFilePath = '',
    createProjectFiles = false,
    composerMode = null,
    hasResponse = false,
} = {}) {
    const requestedAction = String(action || "").trim().toLowerCase();
    const resolvedAction = String(effectiveAction || action || "").trim().toLowerCase();
    const normalizedPrompt = String(prompt || "").trim();
    const hasSelection = !!String(selectedCode || "").trim();
    const questionLike = isQuestionLikeAiCodingPrompt(normalizedPrompt) || isInformationalOnlyPrompt(normalizedPrompt);
    const followUpLike = composerMode === "refine" || (!!hasResponse && questionLike);
    const newPluginCreation = isNewPluginCreationRequest(normalizedPrompt);

    if (createProjectFiles || resolvedAction === "plan") {
        return {
            intent: hasSelection ? "primary" : "success",
            icon: "flows",
            title: "Selection not required",
            message: hasSelection
                ? "This request works from your prompt and workspace targets. The current selection is optional context, not the primary edit target."
                : "Describe the plugin or workspace files to create. No code selection is required for planning or scaffold requests.",
        };
    }

    if (newPluginCreation) {
        return hasSelection
            ? {
                intent: "primary",
                icon: "cube-add",
                title: "Plugin workspace creation",
                message: "Creating a new plugin starts from the plugin workspace. The current selection is optional context and will not limit the generated plugin.",
            }
            : {
                intent: "success",
                icon: "cube-add",
                title: "Selection not required",
                message: "Creating a new plugin starts from the plugin workspace. Describe the plugin you want; no code selection is needed.",
            };
    }

    if (resolvedAction === "edit") {
        if (!hasSelection && currentFilePath) return {intent: 'primary', icon: 'document', title: 'Open file is the edit target',
            message: `The assistant will propose a patch for ${currentFilePath}. Select code to narrow the change.`};
        return hasSelection
            ? {
                intent: "success",
                icon: "selection",
                title: "Selection ready",
                message: "The current selection will be treated as the primary edit target.",
            }
            : {
                intent: "warning",
                icon: "select",
                title: "Select code before editing",
                message: "Edit Code works best with an explicit selection. Select the code you want changed, or switch to Smart Mode for broader guidance.",
            };
    }

    if (resolvedAction === "fix" && requestedAction !== "smart") {
        if (!hasSelection && currentFilePath) return {intent: 'primary', icon: 'document', title: 'Open file is the repair target',
            message: `The assistant will repair ${currentFilePath} using your error and workspace diagnostics. Select code to narrow the change.`};
        return hasSelection
            ? {
                intent: "success",
                icon: "selection",
                title: "Selection ready",
                message: "The assistant will prioritize the selected code while diagnosing and fixing the issue.",
            }
            : {
                intent: "warning",
                icon: "select",
                title: "Selection recommended",
                message: "Select the broken code for a precise fix. Without a selection, the assistant may fall back to diagnostics, file context, or analysis-only guidance.",
            };
    }

    if (resolvedAction === "explain" || questionLike) {
        return hasSelection
            ? {
                intent: "primary",
                icon: "citation",
                title: "Selection optional",
                message: "Your question can be answered without a selection. The current selection will be used as extra context for a more targeted explanation.",
            }
            : {
                intent: "success",
                icon: "help",
                title: "Selection not required",
                message: "Ask the question directly. Select code only if you want the explanation tied to a specific block.",
            };
    }

    if (resolvedAction === "generate") {
        return hasSelection
            ? {
                intent: "primary",
                icon: "code",
                title: "Selection optional",
                message: "Generation can proceed without a selection. The current selection will be used only as shaping context for the generated result.",
            }
            : {
                intent: "success",
                icon: "code",
                title: "Selection not required",
                message: "Describe what to generate. Select code only if you want the output constrained by nearby implementation details.",
            };
    }

    if (requestedAction === "smart" || resolvedAction === "smart" || followUpLike) {
        return hasSelection
            ? {
                intent: "primary",
                icon: "predictive-analysis",
                title: "Selection optional",
                message: questionLike
                    ? "This reads like a question or verification request. The current selection will be treated as supporting context, not an automatic edit target."
                    : "Smart Mode can work without a selection. Because code is selected, the assistant will treat it as primary context if you ask for targeted changes.",
            }
            : {
                intent: "primary",
                icon: "predictive-analysis",
                title: "Selection optional",
                message: questionLike
                    ? "This reads like a question or verification request, so no code selection is required."
                    : "Smart Mode can handle broad requests without a selection. Select code if you want the assistant to focus on a specific block before applying changes.",
            };
    }

    return hasSelection
        ? {
            intent: "primary",
            icon: "selection",
            title: "Selection detected",
            message: "The current selection will be available as context for this request.",
        }
        : {
            intent: "primary",
            icon: "help",
            title: "Selection optional",
            message: "You can submit this request without selecting code, or select a block first for more targeted assistance.",
        };
}

export function buildSmartModeGuidance({
    prompt = "",
    effectiveAction = "",
    selectedCode = "",
    createProjectFiles = false,
    hasResponse = false,
    composerMode = null,
} = {}) {
    const normalizedPrompt = String(prompt || "").trim();
    const resolvedAction = String(effectiveAction || "smart").trim().toLowerCase();
    const hasSelection = !!String(selectedCode || "").trim();
    if (isWorkspaceQualityReviewPrompt(normalizedPrompt) && /deployment requirements/i.test(normalizedPrompt)) {
        return {
            intent: "primary",
            icon: "search",
            title: "Deployment review preview",
            predictedIntent: "Review workspace deployment requirements",
            selectionMode: "The current selection is supporting evidence; the whole workspace is reviewed.",
            expectedResult: "Expect a read-only report separating source findings from deployment setup.",
        };
    }
    const questionLike = isQuestionLikeAiCodingPrompt(normalizedPrompt) || isInformationalOnlyPrompt(normalizedPrompt);
    const followUpLike = composerMode === "refine" || (!!hasResponse && normalizedPrompt.length > 0);
    const newPluginCreation = isNewPluginCreationRequest(normalizedPrompt);

    const predictedIntent = newPluginCreation
        ? "Create a plugin from the workspace"
        : createProjectFiles || resolvedAction === "plan"
        ? "Create or update workspace files"
        : resolvedAction === "edit"
        ? "Edit selected code"
        : resolvedAction === "fix"
        ? "Diagnose and fix code"
        : resolvedAction === "generate"
        ? "Generate new code"
        : resolvedAction === "explain" || questionLike
        ? "Answer or explain"
        : "Analyze first, then choose the safest path";

    const selectionMode = newPluginCreation
        ? hasSelection
            ? "The current selection is optional context; it will not limit the new plugin."
            : "No selection is required. Smart Mode starts from the plugin workspace."
        : createProjectFiles || resolvedAction === "plan"
        ? "Selection is optional; workspace targets matter more."
        : resolvedAction === "edit"
        ? hasSelection
            ? "Current selection will be treated as the edit target."
            : "Select code if you want Smart Mode to perform a precise edit."
        : questionLike
        ? hasSelection
            ? "Current selection will be used as supporting context, not an automatic edit target."
            : "No selection is required for question or verification requests."
        : hasSelection
        ? "Current selection will be treated as high-priority context."
        : "No selection is required, but selecting code narrows the result to a specific block.";

    const expectedResult = newPluginCreation
        ? "Expect complete plugin workspace files that can be reviewed or applied."
        : createProjectFiles || resolvedAction === "plan"
        ? "Expect a plan or workspace-file response rather than a direct single-file patch."
        : resolvedAction === "edit"
        ? "Expect a targeted code change if the selection is clear."
        : resolvedAction === "fix"
        ? "Expect diagnostics first, and then a fix only when the request is specific enough."
        : resolvedAction === "generate"
        ? "Expect new code or a suggested implementation shape."
        : resolvedAction === "explain" || questionLike
        ? "Expect an explanation, verification answer, or troubleshooting guidance."
        : "Expect Smart Mode to stay conservative when the request is ambiguous.";

    return {
        intent: questionLike ? "success" : "primary",
        icon: "predictive-analysis",
        title: followUpLike ? "Smart Mode follow-up" : "Smart Mode preview",
        predictedIntent,
        selectionMode,
        expectedResult,
    };
}
