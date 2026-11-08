# Design

## Context

See proposal.md for motivation. ProjectConfig currently holds a concrete profile and exact scenario-text resource map. Shared ProjectService prepares configurations before immutable SQLite revisions; all run and recovery paths freeze those snapshots. Web and Desktop already share authenticated ProjectOperation RPC and React/HeroUI workbench.

## Goals / Non-Goals

Goals: account-local reuse, stable versions and actionable diffs, unchanged running snapshots, independent portable exports, shared UI and validation. Preserve existing project documents via defaulted optional binding metadata.

Non-goals: cross-account sharing/permissions, external synchronization, runtime hot reload, additional resource kinds, editing remote Java deployments.

## Decisions

- Add schema v7 with account-owned resource heads (kind, latest revision, deleted marker) and immutable resource revisions (name, description, typed payload, timestamps). Soft deletion preserves historical binding verification without removing project contents. Page reads are bounded; usage lists latest project bindings only.
- Server payload contains host plus optional tcpPort and udpPort; scenario payload contains exact source text and computed compatible editions. Rust validates host/ports, parses scenarios and tries each edition with terminal variables; a library scenario must prepare on at least one edition. Save and project preparation remain authoritative.
- Add defaulted `resourceBindings` metadata to ProjectConfig. Each binding identifies a concrete destination (common server, indexed group server, scenario resource path), source ID/revision/name and whether a group inherits the common preset. Endpoints and scenario texts remain materialized in the existing profile/resources. No library read occurs during run/recovery preparation.
- Resource selection updates project drafts. Common server selection assigns transport-specific ports to inheriting groups; explicit independent group targets stay separate. Editing a linked destination requires detach or choose another resource. Indexed group bindings are remapped on group removal; new groups can inherit the common preset. Binding consistency is verified on normal save to avoid misleading provenance.
- Updates use immutable preview tickets consisting of resource ID/revision, expected project revisions and resolved next snapshots returned by the shared service; apply recomputes against the same fixed source and expected revisions. A transaction validates all selected projects and creates all revisions atomically. Current draft selection is updated locally; saved multi-project updates are explicit and refuse stale revisions. Resource-only changes never launch or stop tasks.
- Export materializes full existing fields and removes account-local binding IDs with a compatibility notice. Import strips any incoming bindings and retains complete payloads. CLI profile output has no library dependency. Project copies within an account retain valid pinned bindings.
- Add a global library mode in the existing shell, with server/scenario tabs, pagination, create/edit forms, resource versions/usage and update preview. Reuse scenario template creation and JSON guide. Project selectors show names/source revisions and update/detach actions. Publishing local server/scenario settings creates a library revision without changing other projects.
- Reuse one configuration comparison pane for message envelopes, variable bindings, location generation, initial variables, raw-send response metadata and complex assertion values. Each root block owns one JSON editor; recursive form fields do not create additional editors. Keep layout/width and editor drafts in the document view scope, stack in narrow containers, and retain the editor when a general configuration changes JSON type. Synchronize valid edits through exact AST token replacement after syntax, duplicate-key and visual-budget checks; keep incomplete JSON beside an inert last-valid form with local reset and save protection. Group ordinary step fields in responsive bordered panels using the same HeroUI theme tokens.
- Provide saved-version inspection and project usage/update in one on-demand drawer shared by server and scenario editors, without requiring a source save. Keep historical contents separate from the live draft and load paginated usage only when its tab is active. Label the saved source revision explicitly; unsaved library drafts never participate in project updates and remain intact afterwards. New resources show no usage panel until first saved.
- Render update previews and selection-drawer comparisons through one lazy CodeMirror MergeView: readonly aligned original/new panes, independent line numbers, red/green line and character changes, shared vertical and synchronized horizontal scrolling, chunk navigation and optional wrapping. Reuse editor syntax/theme tokens; compare scenario source verbatim to preserve large integers. Bound the diff search with a timeout and disclose coarse chunks without truncating documents. No per-chunk acceptance controls; the existing whole-update confirmation remains authoritative.
- Generate new selected-library scene paths from resource creation time in the user's local display timezone plus a short stable ID-derived suffix and revision (`library-yyyyMMdd-HHmmssSSS-suffix-vN.json`); use numeric collision suffixes without overwriting local content. Reuse existing pinned paths verbatim, including legacy names; do not migrate project references or database IDs.

## Risks / Trade-offs

- Indexed group destinations can drift after deletions → shared frontend remapping plus Rust destination/duplicate validation and regression checks.
- Cross-project updates could overwrite concurrent work → explicit preview, expected revisions, transactional application and warnings for unsaved local drafts.
- A deleted source must not block a long run → materialized project data and immutable deleted-source revisions; selection/updates reject deleted heads.
- Library scene compatibility can vary by terminal data → preflight with representative variables for discoverability, then actual per-project preflight when selected; original text remains untouched.
- Old executables reject additive schema/config fields → pre-upgrade backup remains in existing database workflow; portable exports remove host-specific binding metadata.

## Migration Plan

Add additive schema v7 inside the existing migration transaction and backup path. Existing configurations deserialize with empty bindings and retain all behavior. Verify upgrade/backup/restore, account isolation, exports and frozen runs in isolated workspaces.
