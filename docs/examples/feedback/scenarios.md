# Exercising the developer feedback loop

These scenarios run locally against fixtures. They make no claims about live agents or production SDK defects.

| Scenario | Inputs and observable result |
| --- | --- |
| A · SDK defect | The synthetic reload fixture in services/feedback/feedback.test.mjs supplies expected and observed state, SDK version, test reference, error code and symbol. Import preserves reported status. |
| B · Missing capability | Create the supplied capability.json from this directory. This historical fixture describes the former private snapshot viewer. Inspect its report with the CLI. |
| C · Documentation gap | Use the draft below against a fixture whose guide omits the action-binding example. Compare the installed SDK declarations and the toolkit implementation reference. Retain the observed gap in the fixture guide as evidence. |
| D · Repeated workaround | Create two repeated-workaround drafts with distinct anonymized project IDs, matching version, error code and symbol. Summarize shows two observations and one group. Run group ID separate to split a false match. |
| E · Security | Create the same observation with category security. Local review works. Attempting issue-preview after acceptance fails with private reporting guidance. |
| F · External factory | Load the toolkit skill in the external client. Read fdo_get_feedback_schema, create an observation with fdo_create_feedback, inspect it and save the report field returned by fdo_export_feedback. Run CLI validate on that artifact. |
| G · Platform improvement | Record review ID confirmed --evidence FIXTURE, followed by accepted, resolved with the reviewed fix identifier, then regression-verified with the executed passing test reference. Inspect displays the local review history. |

~~~json
{
  "source": "ci",
  "category": "documentation-gap",
  "component": "toolkit",
  "title": "Fixture guide omits action binding",
  "description": "The test guide supplied to the fixture describes rendering a button but omits binding its click handler.",
  "versions": {"sdk":"1.9.2"},
  "evidence": {
    "origin":"user",
    "basis":"observed",
    "symbol":"defineRenderOnLoadActions",
    "documentation":["references/implementation.md"],
    "fixture":"guide-without-binding-example"
  },
  "suggestion":"Add a tested binding example to the fixture guide."
}
~~~
