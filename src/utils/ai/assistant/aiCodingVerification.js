export function pluginTestsVerificationCheck(result) {
    return {id: 'tests', label: 'Plugin tests',
        status: result?.success !== true ? 'failed' : result?.skipped ? 'not-run' : 'passed',
        detail: result?.success !== true ? String(result?.error || 'Plugin tests did not complete successfully.')
            : result?.skipped ? 'No plugin tests were found.' : 'The host test runner completed successfully.'};
}
