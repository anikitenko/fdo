# Source Control in the plugin editor

Open **Source Control → Connect source folder** and select the unsigned plugin source checkout. For a plugin inside a monorepo, review the repository root in the confirmation dialog. Branch changes and commits apply to that entire repository. The attachment lasts for the editor session.

Install Git on the desktop application's PATH and configure Git user.name and user.email for commits. A plain directory stays a plain directory until you choose **Initialize repository**. To clone, select an empty directory and enter a credential-free HTTPS repository URL.

Use **Repository actions (…) → Save active file to source** to write your editor buffer to disk. The **Unsaved files** section lists editor files whose contents differ from the connected folder, including editor-only files. Git can show zero changes until you save. Select a name to open it, or **Save all** to write pending files. Failed saves stay listed for review. Files with unresolved disk conflicts require review first. For a file deleted in the editor, choose **Apply deletion…** to confirm removal from disk. Under **Changes**, inspect the diff against the index and stage individual files or the group. Under **Staged changes**, inspect the index against HEAD, enter a message and choose **Commit staged**. The active branch, upstream, ahead/behind counts and recent history are shown in the same panel.

The repository menu includes **Expand panel** to widen the editor sidebar. **Return to sidebar** restores the previous layout and keeps your draft and selection. Use Tab to reach controls and Escape to dismiss a menu. Click the branch name to switch or create a branch. Click a filename to view its diff, use its plus or minus to stage or unstage it, and select file icons for a group action. **Pull requests** opens the review page for a supported HTTPS origin on GitHub, GitLab or Bitbucket.

**Open in…** in the repository menu opens the repository folder or an installed VS Code, WebStorm or IntelliJ IDEA command-line launcher. External editors and coding agents work directly in that checkout. FDO watches source directories, the Git directory and references. Use **Refresh** after an interrupted operation. If disk and editor edits overlap, use **Compare** before selecting the version to keep. Keeping the editor version still requires an explicit save.

**Generate** prepares an Explain request with branch information, changed paths, recent scoped history and a bounded staged diff. Review the draft, send it through the existing assistant, and copy the suggested message into Source Control. The commit button remains a separate action.

Fetch, pull and push use HTTPS. Pull requires a fast-forward and pull/push require an upstream. The host supports the macOS Keychain helper for HTTPS operations. Interactive authentication, SSH, custom Git configuration and advanced workflows can be handled in your external IDE. Complete Git conflicts there and refresh. Open the file context menu with a right-click or Shift+F10 and choose **Discard disk changes…** to restore a tracked working file from the index after confirmation.

The host checks the editor frame, source path, Git configuration and operation arguments. Source text synchronization is limited to supported text extensions, 512 KiB per file and 8 MiB per workspace. Dependencies, hidden files and generated output are excluded from the source import. For large or binary changes, use an external Git client. Installed plugin homes and signed plugin roots cannot be attached.

See the [workspace architecture decision](decisions/git-plugin-workspaces.md) and [snapshot guide](WORKSPACE_SNAPSHOTS.md).
