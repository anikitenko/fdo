# SSTP scoped session on macOS

The FDO plugin uses the public scoped process session API (SDK 1.10). Its process scope starts a fixed local launcher under the desktop user's identity. The launcher requests macOS administrator authorization for one fixed-profile SSTP worker. Installing the files creates no daemon, setuid binary or sudoers entry.

## Connect from FDO

1. Use an FDO build with scoped process sessions and deploy the reviewed plugin through the editor. In Manage Plugins, grant the installed plugin `system.process.start`, `system.process.exec` and its custom `system.process.scope.sstpc-connect` scope. Allow only `/usr/local/libexec/fdo-sstpc-connect` as the executable. The launcher accepts zero arguments. Choose an appropriate scope timeout for the session duration.
2. In Settings → Credentials & SSH choose the same installed plugin. The generated example reads the Secret String **sstpc-password**. An existing credential with this name is ready to use. For credential reads grant `secrets.use` and `secrets.get`. The optional Save password action also requires `secrets.set`.
3. Enter the one-time code in the plugin and choose Connect. The backend reads the saved password, appends the code literally and sends it over stdin. The macOS authorization dialog takes Mac account credentials or another system-approved authentication method. It is separate from VPN authentication.
4. The launcher emits `Starting SSTP session` after local authorization. It emits `Connection established` only when the SSTP state machine reports that transition. A plugin can observe these through SDK session output. A running process alone does not establish connectivity. Disconnect or unload closes the session.

## Operator setup

Use macOS with the command line developer tools, Python 3, Homebrew libevent and openssl@4. Obtain the original sstp-client **1.0.21** release tarball. The builder checks its SHA-256 before extraction. Run the build and installer as the ordinary desktop user.

```sh
python3 -B macos/build.py --source /path/to/sstp-client-1.0.21.tar.gz \
  --output /path/to/new-bundle --account YOUR_ACCOUNT --endpoint SERVER_IPV4:PORT
python3 -B macos/install.py /path/to/new-bundle
```

The default profile checks the system CA file and the server IP. For a deliberately unverified server, the operator may specify `--cert-warn` at build time. This permits an impersonating server to receive authentication traffic. The endpoint, account, certificate policy, executable and PPP arguments are fixed at build time. Profile changes require reviewing and replacing the installation. The installer refuses existing destinations. Record the installed files before removing or replacing one.

The build uses the pinned upstream client entry and the macOS system pppd. The credential enters the upstream parser in private worker memory. It never appears in an OS process argument list. Upstream pppd uses a temporary restricted options file as part of authentication. The worker's raw output is discarded; only a readiness marker crosses back to the plugin. Existing system PPP hooks and routes apply.

The privileged bundle is installed under `/Library/PrivilegedHelperTools/net.flexdevops.sstpc`. The root-owned launcher entry lives at `/usr/local/libexec/fdo-sstpc-connect`. Installation verifies the protected copies against their pre-authorization hashes. Each connection uses a private local socket and checks the OS identity of its peer before sending credential bytes. Closing that socket stops the supervised worker. Plugging in a different executable, shell, argument vector, or environment is outside this protocol.

## Local regression tests

```sh
python3 -B macos/test_session.py
```

These tests use a synthetic worker, an unprivileged macOS process and Unix sockets. They exercise framing, fixed arguments, readiness, disconnect, malformed input, peer path restrictions and installer checks. They require no VPN or administrator access. This helper targets interactive macOS desktop deployments. Windows, Linux and standalone containers require their own operator-provisioned adapters.
