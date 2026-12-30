# Offline attribution exercise

This is an isolated exercise for reviewers. Its observations stay in test fixtures. They add zero retained discoveries, feedback records or publication decisions.

## Locate the first observable mismatch

Run `node scripts/run-jest.cjs --runInBand tests/unit/improvement-attribution.test.js` from the checkout with the qualified SDK 1.17.0 installed. The six tests exercise the registered coding handler, installed authoring evidence, provider admission and local registry checks. The network adapter is mocked. It inspects serialized chat messages before constructing a reply. No model runs.

For the mixed-import example, import the SDK root's `DOM` as `Base`, bind the UI entrypoint to `UI` and request `Use UI.DOM.createClassFromStyle.` Compare the required contracts and the separate root-only concept. Matching the word `DOM` anywhere in the prompt would confuse these two exports.

| Synthetic test condition | Evidence in one mocked chat POST | What the observation supports |
| --- | --- | --- |
| Simulated old selection | Both `sym:.:DOM` and `sym:./ui:DOM` required, plus `dom:cac612d4d6e0de8f` | The host promoted a separate root import before receiving an answer. |
| Current host with the same input and answer | Only `sym:./ui:DOM` for DOM, no root concept | The selector respects the explicit UI receiver. |
| Request only Base | Required root declaration and root concept. UI is at most optional. | The selected root alias still works. |
| Request both receivers | Both required declarations and the root concept | An explicit second binding survives. |
| Current host, wrong mock answer | Correct UI contract and no root concept. The response constructs `Base`. | The wrong choice first appears in the generated answer. One controlled failure says nothing about a real model's reliability. |

The first row injects an extra alias signal into the selector's task input. It is a synthetic equivalent of the old admission error. The test leaves the actual user request, source, SDK fingerprint and physical transport unchanged. The two DOM contracts each contain `createClassFromStyle(styleObj: DOMStyleMap): string;`. The earlier 1/3 precedence result recorded the same unwanted root selection in both attempts for namespace and direct UI requests. Attribution for this specific mismatch belongs to FDO admission. No documentation change or model answer explains a wrong contract present before the response.

For independent confirmation, run `shasum -a 256 -c SHA256SUMS`, `bash original.sh` and `bash positive.sh` from the supplied `fdo-review-oracles-k1-precedence` bundle. Its three reproductions and six independent controls use mocked OpenRouter routing rejections with two physical attempts per case. That traffic is separate from the five mocked chat POSTs above. Neither retries nor repeated probes increase discovery counts.

## Separate applicability from diagnosis

The remaining tests perform no provider calls. They use production repair transitions with synthetic in-memory records and a real local registry check.

* **Project mistake.** The registry rejects a forbidden `window` reference already present in source. Removing only its qualifier clears the finding. Explicit local review can label the cause as project-specific.
* **Unknown.** A failed proposed edit leaves the same operation unresolved. At the deliberately selected threshold of one the opportunity is visible, with unknown cause, no review and no independent validation.
* **SDK drift.** A registry-passing repair imports root `DOM`. In a disposable installed package copy, removing only its ESM runtime export leaves the UI namesake and declarations intact. Retrieval goes from one match to zero with `SDK export removed`, and returns to one on restoration. A synthetic version-only change also requires revalidation. The original record stays unchanged throughout. This is a dependency check, with no release experiment or conclusion about obsolescence.

The registry fixture uses the supported root import because the current publishing policy rejects a direct UI subpath import. The mixed-import exercise tests coding admission independently of publishing approval. No policy was relaxed for either exercise.
