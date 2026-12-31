# `src/core/c2c`

Remote C2C (Client-to-Client) Desktop Workbench state, protocol adapters, media/detail stores, and workbench view components.

## Hook Module Architecture (Acyclic DAG)

`useC2CRemote` is decomposed into 9 focused single-responsibility modules with zero barrel re-exports, zero `core/c2c -> core/ui` reverse imports from non-UI logic modules, and zero circular imports:

1. **`c2cTypes.ts`**: Shared cross-module leaf contracts (`UseC2CRemoteOptions`, `InlineImageResult`, `RemoteImageResolver`, `RemoteFilePreviewRequest`, `CredentialScopeState`) and shared pure helpers (`isPermissionOutcomeApproved`, `isUnsupportedBatchLandError`, `toInlineImageResult`).
2. **`c2cDetailStore.ts`**: On-demand entry detail pull controllers (`RunningDetailPullController` pool), approval detail reassembly (`approvalDetailsById`, `loadMoreApprovalDetail`), and socket disconnect/resync/delta invalidation hooks.
3. **`c2cMediaCache.ts`**: Bounded LRU `Blob` image cache (`RemoteBlobImageCache`), inline/asset image loading & optimistic sent-image pre-warming, file preview drawer state (`openRemoteFile`, `refreshRemoteFile`, `closeRemoteFile`), resumable uploads (`uploadFileToNode`, `uploadRemoteFile`, abort), and node skills hydration. Decoupled from Demo mode via `C2CMediaDemoHandlers`.
4. **`c2cDemoSessionEngine.ts`**: Self-contained Demo Mode simulator for session selection, streaming assistant turns, prompt queue control, shell execution/highlight/completion, approval resolution, provider handoff, and media/skills handlers.
5. **`c2cDemoBranchEngine.ts`**: Self-contained Demo Mode simulator for side-branch broadcast, follow-ups, single/batch landing (including merge-group invariants), cancel/prune/restore/update/peek, and mainline epoch reset/undo.
6. **`c2cSocketBridge.ts`**: `HubSocket` WebSocket lifecycle, credential-scope cache invalidation, all 11 protocol event handlers (presence, inventory, snapshot, delta, approvals, branch disposal, child completion), session selection, and resync/retry helpers.
7. **`c2cSessionActions.ts`**: Real-network (and Demo-delegating) session actions: transcript & node pagination, prompt dispatch & force-interrupt steer, queue control, shell execution/highlighting/completion, workspace file search, cancellation, approval decisions, optimistic config updates with targeted rollback, provider switching with guarded rollback, and session creation + immediate send/shell.
8. **`c2cBranchActions.ts`**: Real-network (and Demo-delegating) side-branch and mainline epoch RPC actions (`broadcastBranches`, `createAndBroadcastRemotePrompt`, `sendBranchPrompt`, `landBranch`, `landBranchesBatch` with explicit unsupported-RPC sequential fallback, `cancelBranch`, `pruneBranch`, `restoreBranch`, `updateBranch`, `peekBranch`, `resetMainline`, `undoMainlineReset`).
9. **`useC2CRemote.ts`**: Thin React Hook composition shell wiring shared state/refs, derived memos (`activeRemoteSession`, `activeRemoteNode`, `isRemoteBusy`, `streamingBranchIds`), and symmetric session/connection teardown (`detachRemote`, `resetRemote`).

## Symmetric Teardown Invariant

Resource cleanup is kept symmetric across all four exit/switch paths:
- **`selectRemoteSession` (session switch)**: Stops previous session detail controllers, unsubscribes previous WS session, and aborts any in-flight Demo turn.
- **`detachRemote`**: Stops active detail controllers, unsubscribes WS session, aborts Demo turn, clears shell info, resets file preview state, and revokes/clears the blob (`revokeAll(false)`), asset, in-flight, and skills caches (retaining only `pendingSentImagesRef` until full reset or credential-scope change).
- **`resetRemote`**: Aborts Demo turn, clears Demo reset undo state, clears connection-scoped detail/media/blob/pending-image caches, closes and resets `HubSocket`, and resets all pending UI flags and preview state.
- **Hook unmount**: Aborts Demo turn, revokes all `Blob` URLs (`revokeAll(true)`), and closes the active `HubSocket`.

## Supporting Modules

- `branchDisplay.ts`: Shared non-UI agent alias map, agent display name resolution, and Markdown preview stripping consumed by both `c2cDemoBranchEngine.ts` and `src/core/ui/branchHelpers.ts`.
- `remoteSessionState.ts`: Pure reducers for snapshots, coalesced deltas, approvals, config normalization, and node inventory.
- `detailReassembler.ts`: UTF-8 byte-slice reassemblers and `RunningDetailPullController`.
- `fileTransfer.ts`: Resumable chunked node file upload helper.
- `remoteBlobImageCache.ts`: Deterministic LRU `Blob` URL cache.
- `RemoteTranscriptView.tsx`, `FilePreviewDrawer.tsx`, `preview/`: C2C UI components and preview plugin registry.
