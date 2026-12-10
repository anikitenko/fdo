# Keep Git in the plugin workspace host

The built-in editor stores models in VirtualFS and can restore them from local snapshots. Plugins run under a separate capability and signing model. Git operates on a disk worktree, an index and references shared by every client of that repository.

The Electron main process owns the user's source-directory selection, discovers the repository root and executes typed workspace operations. A nested plugin can belong to a larger repository. Connecting it requires confirmation of that repository scope. Each editor window owns its attachment and subscriptions.

Monaco presents the working copy and index comparisons. The assistant receives reviewable text for its existing Explain action. Both use the same repository state as external editors. Neither needs a command shell or access to credentials.

This adds an explicit save boundary between the virtual editor and disk. Git commits capture staged disk content. Snapshots continue to capture the virtual editor. Deployment and signature verification remain independent lifecycle operations.
