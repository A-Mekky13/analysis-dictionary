# ADR 0001: Use static metadata snapshots

- Status: Accepted
- Date: 2026-08-31

## Context

The site is an internal visual dictionary for multiple SSAS Tabular models. It must be safe, fast, and simpler to operate than a live application connected to Analysis Services.

## Decision

Use a scheduled, read-only C#/.NET extractor to produce JSON snapshots. A static Next.js site reads those files.

`Analysis Services -> scheduled extractor -> JSON snapshots -> static website`

The browser never connects directly to Analysis Services. Credentials and connection strings are not written to the snapshots.

Generate a new snapshot once every three days.

## Consequences

- The site shows metadata as of the most recent successful extraction, not live metadata.
- The site needs a visible snapshot timestamp so users know when its information was captured.
- Extraction failure must not destroy the last valid snapshot.
- Hosting needs only static-file support; no application database or web backend is required for the first version.
