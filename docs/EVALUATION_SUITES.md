# Private evaluation suites

A contract defines how one named function should behave. FDO runs the active suite locally, after the protected workspace tests pass. A failing check blocks Apply. The designer can also run checks against the current implementation before a repair. That preview never counts as verification of a proposed change.

## Create examples in the assistant

Open **Agent settings → Contracts** in a workspace task, or search for **Contract designer** in the command palette. This works in the editor and companion without a provider account. From the setup view, choose **Design local checks**. An uncreated plugin has no workspace contract.

1. Choose **New suite**. Give it a versioned name such as **Price calculation v1**. Find a module with file autocomplete and enter the exact export name. The module must be standalone with a synchronous named export and no imports.
2. Add a named criterion. Boundary checks cover edge conditions, differential checks compare against an independent implementation, and property checks encode invariants as expected outcomes. These labels describe the evidence. All three use exact scalar comparison.
3. Enter the arguments in order and the expected result. Choose Number, Text, Boolean or Null for each value. For a zero-argument function remove the last input. Use **Add case** for another example of the same rule, or **Add criterion** for a different rule.
4. Choose **Review suite → Run preview**. A failure may be the bug you set out to reproduce. Check that your expected values come from a trusted specification. Use **Edit suite** to correct mistakes.
5. Choose **Save and activate** and confirm. Select a new private `.fdo-eval` file outside the plugin and any shared or synced folder. Canceling preserves the prior active revision. To edit a saved example document, use **Import suite → Edit suite** and save the revised examples under a new name.

## Generate many cases with TypeScript

Use Node 24 or newer and the repository dependencies. Run code only in a trusted authoring environment. The desktop application accepts data files and never imports a TypeScript module from a plugin.

Here is an example for a function that reverses Unicode code points. Save this as a private `.mts` script beside [suite.mts](../scripts/evaluations/suite.mts). Run the script from an empty private directory so the export lands there.

```ts
import {writeSuite, type Suite} from './suite.mts'

const suite: Suite<[string]> = {
    path: '/logic.ts',
    symbol: 'reverse',
    source: 'Code point reversal v1',
    reference: value => Array.from(value).reverse().join(''),
    criteria: [
        {name: 'Whitespace', kind: 'boundary', inputs: [[''], [' a ']]},
        {name: 'Unicode', kind: 'differential', inputs: function* (seed) {
            for (let i = 0; i < 32; i++) {
                yield [String.fromCodePoint(0x1f300 + ((seed + i) % 128)) + 'A'] as [string]
            }
        }},
    ],
}
writeSuite('reverse-v1.fdo-eval', suite, 236)
```

`compileSuite` returns a validated version 1 data manifest. `writeSuite` also checks repeatability by compiling twice and refuses to overwrite a file. The seed is passed to the generator and controls replay order. Keep one seed and the same reference throughout a repair. Use a different seed for independent trials. Repeatable results alone cannot establish that the reference is correct.

Use **Import suite** to choose the file in the system picker. Check the module, export, criteria, counts and seed, then run the preview and choose **Activate suite**. The designer shows aggregate results for compiled suites. Change the original trusted definition to revise generated cases. The [Rose generator](../tests/fixtures/plugin-issues/rose.eval.mts) and its [compatibility tests](../tests/evaluations/suite.test.mts) demonstrate 407 cases, seven criteria, three seeds and special number encoding. The calculator reference stays in test fixtures.

## Storage, privacy and limits

- The selected workspace has one active suite. Keep previous exports to switch back via **Import suite**. Existing local version 1 manifests remain readable. Earlier validation becomes stale when a different revision is installed. Start a fresh repair to obtain new evidence.
- Both file formats contain private inputs and expected answers. Keep them outside plugin source, version control, issue reports, attachments and skills. They are local files in readable form. The assistant receives neither the reference implementation nor the private cases. A diagnosis may receive an aggregate failure signal.
- Compiled files contain a strict version 1 manifest. Visual documents add an explicit `fdo-examples-v1` envelope for editing. The desktop host installs only the validated inner manifest. The host binds the workspace to the editor frame and checks the expected revision and pending selection before replacing it atomically.
- Each suite supports 1–16 distinct criteria, 1–1,024 total cases and at most eight arguments per case. The file limit is 512 KiB. Labels start with an ASCII letter or digit and may contain letters, digits, spaces, hyphens, periods and underscores up to 64 characters.
- Text is limited to 2,048 characters. Numbers use JavaScript semantics including `-0`, `NaN`, `Infinity` and `-Infinity`. The verifier compares results with `Object.is`. There is no tolerance or implicit string conversion.
- Preview requires an eligible file and a successful isolated execution. Exceptions in a case count as failures. A missing export, unsupported dependency or timeout requires correction before activation. A preview cannot write source, approve a repair or promote a lesson.

Run `npm run test:evals` for the typed authoring checks. The [gateway guide](AI_GATEWAY_ADAPTIVE_REPAIR.md) lists the repair and Electron test commands.
