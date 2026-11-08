# Spec Delta

## Purpose

为同一账号的多个模拟项目提供可复用的测试服务器与场景资源，并通过固定版本、显式更新和完整项目快照保持长期运行及跨宿主导出的可重复性。

## ADDED Requirements

### Requirement: Account-owned versioned resource library
The system SHALL persist named server presets and scenario resources per account, support bounded listing, creation, immutable revisions, optimistic edits, deletion and project usage queries, and prevent access through another account or a revoked session.

#### Scenario: Resource ownership and revision conflict
- **WHEN** a user edits an old resource revision or accesses another user's resource identifier
- **THEN** the system rejects the stale edit or returns the same not-found result as an absent resource without exposing other users' data

### Requirement: Discoverable shared resource workbench
Web and Desktop SHALL expose the same resource library outside project navigation, with forms for servers, templates and JSON guidance for scenarios, version and usage details, and project resource publication.

#### Scenario: Create reusable resources
- **WHEN** a user creates a named server with TCP and UDP ports or creates a scenario from a template
- **THEN** the resource is selectable by that user's projects without exporting or reimporting JSON

#### Scenario: Inspect usage before editing a saved resource
- **WHEN** a user opens an existing server's inline editor or chooses version and project usage from a scenario editor without modifying or saving the resource
- **THEN** the workbench displays project usage and saved-revision update controls without requiring a source save
- **AND** the saved revision is labeled explicitly and unsaved library edits are excluded from project updates and retained afterwards

### Requirement: Scenario document workspace
Web and Desktop SHALL present the shared scenario library as a paged navigator beside an independent document editor, with separate scrolling for execution steps and parameters. Saved resource metadata SHALL be available on demand and new resource metadata SHALL start expanded. Version and project usage details SHALL remain available without being repeated below the visual editor.

#### Scenario: Switch scene documents while editing
- **WHEN** a user edits a shared scenario, switches to another scenario and reopens the first
- **THEN** its resource form and exact source draft are retained separately from the other document, and the editor is outside a table collection
- **AND** closing tool windows does not remount the document, and switching to JSON displays a source editor that uses available workspace height

### Requirement: Pinned project bindings
Projects SHALL retain concrete executable configuration and the identity and fixed revision of each selected library resource. Common servers and group-specific targets SHALL support TCP/UDP endpoints; project-local overrides and detached resources SHALL remain supported.

#### Scenario: Mixed transports and custom target
- **WHEN** a project selects a server preset for its common target and groups use TCP and UDP
- **THEN** inheriting groups use the preset's corresponding ports and an explicitly configured independent target remains configurable separately

#### Scenario: Readable generated scenario paths
- **WHEN** a user selects a library scenario that has no existing pinned path for that source revision
- **THEN** its generated path contains a creation-time prefix, a short stable suffix and its revision, with numeric collision handling that preserves existing project resources
- **AND** selecting an already pinned revision reuses its original path, including historical paths, without rewriting references or source IDs

### Requirement: Explicit updates and frozen execution
Resource edits SHALL leave projects and runs unchanged. The user SHALL be able to inspect changes and explicitly update selected project references using expected project and resource revisions; accepted updates create new project revisions without mutating active or recovery snapshots.

#### Scenario: Selective update with conflict
- **WHEN** a user previews a new resource version for several projects and one project changes before update acceptance
- **THEN** the update rejects the conflicting request without partial project revisions, preserves all running snapshots, and permits a refreshed explicit update

#### Scenario: Inspect source changes in aligned panes
- **WHEN** a user opens a resource-selection comparison or a saved project update preview
- **THEN** Web and Desktop display the same readonly original/new diff with aligned lines, red/green line and inline changes, synchronized scrolling, change navigation and optional wrapping
- **AND** scenario source remains verbatim, identical contents are labeled explicitly, and complex comparisons may mark coarse changes within a bounded search budget without truncating source
- **AND** applying changes still requires the existing whole-update action, without individual chunk acceptance controls

### Requirement: Durable snapshots after deletion and export
Deleting a library item SHALL remove it from new selections while retaining existing project contents. Project export and CLI export SHALL include resolved endpoints and scene texts; importing a project into another account or host SHALL execute independently of the original library.

#### Scenario: Deleted or unavailable origin
- **WHEN** a bound resource is deleted or an exported project is imported into an empty resource library
- **THEN** the project keeps executable concrete data, indicates detached or unavailable origins as applicable, and does not resolve account-local identifiers against another user's library

### Requirement: Validation and compatibility
Server presets SHALL require a valid host and at least one valid transport port. Scenario source SHALL retain exact JSON text and be checked by the shared Rust scenario parser and supported-edition preflight; applying resources SHALL preserve edition checks and project recovery requirements.

#### Scenario: Legacy edition rejects batch position
- **WHEN** a batch-position scenario is assigned to a 2011 group
- **THEN** project preflight rejects the incompatible configuration before opening network endpoints and leaves the prior revision intact
