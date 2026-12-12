# Developer Insights

Browse public FDO plugin feedback and draft a GitHub issue. Desktop packages include the plugin source in `plugin-development/examples/developer-insights` under the application resources directory. Copy it to a writable workspace, open it through the FDO editor’s **Create Plugin → folder** workflow, build, sign, install and activate it. This version targets SDK 1.9.2.

## Load issues

In **Manage Plugins → Developer Insights**, grant **Network access**, **HTTPS requests** and **Secure Public Web Scope**. Open the plugin and choose **Load issues**. It queries `anikitenko/fdo` for issues labeled `dev-feedback`, ordered by last update. It sends anonymous GET requests to the GitHub API. The list stays idle until you load or change pages. A failed refresh preserves the previous list and displays the error inline.

Select a title to open the description and comments. The list shows up to 15 issues per page. Comments load on opening a discussion and are paginated in groups of ten. Long descriptions and comments include a continuation notice. **Open issue on GitHub** shows the complete thread. Press Escape or choose **Close** to return to the list.

## Submit the first report

Choose **New feedback**, enter a title and explain what happened. Add the expected behavior, component and version, reproduction and suggested improvement where available. **Continue on GitHub** sends the entered fields in the browser URL to the repository’s **Plugin developer feedback** form. Review and submit there. The form requires no plugin read grant, MCP configuration, local feedback store or GitHub token. Keep private material out of the URL. [Private security reporting](../../SECURITY.md)

Merging the [issue form](../../.github/ISSUE_TEMPLATE/developer_feedback.yml) into `main` triggers the [label setup workflow](../../.github/workflows/developer-feedback-label.yml). It creates `dev-feedback` if missing and preserves an existing label. The workflow needs GitHub Actions permission to write issues. With Actions disabled, create the label once under **Issues → Labels**. GitHub applies it when a developer submits the template. Add the label to older feedback issues to include them. Search indexing and GitHub’s anonymous API limits can delay results.

## Implementation

The UI uses SDK DOM rendering, injected Pure CSS and Font Awesome, and native modal dialogs. Workshop 2 demonstrates the network permissions and inline error handling. SDK example 13 demonstrates modal dialogs. Hyperstack Availability provided a reference for keeping operations and status together in the toolbar. Neighboring repositories are development references only.

The plugin has one source, GitHub Issues. The optional CLI and MCP private review tools are independent. The desktop workflow uses the standard plugin network policy and external-link handler. Other runtimes need an equivalent HTTPS-capable backend and browser link handling. Docker behavior has not been verified.

The [issue list](../../docs/assets/developer-insights.png), [discussion](../../docs/assets/developer-insights-discussion.png) and [draft form](../../docs/assets/developer-insights-draft.png) were captured in Electron using a fixture issue. The separate live API smoke test runs with `FDO_TEST_PUBLIC_GITHUB=1`.
