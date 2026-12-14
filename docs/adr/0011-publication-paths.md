# 0011. Publication paths are detected from the package

- Status: Accepted
- Date: 2026-11-27
- Last amended: 2026-12-14

## Context

Modules publish in three ways: (1) IG Publisher package through a feed registered in the FHIR registry, (2) Simplifier builds the package (Bake), (3) IG Publisher package uploaded to Simplifier. Only one MII feed is registered in `FHIR/ig-registry`: the basis feed, which also lists soziodemographie; no MII guide is in `fhir-ig-list.json`. Other modules' feeds exist on GitHub Pages but are not registered.

## Decision

- The path is read from the pinned package itself (`.index.json` index-version 2 / `tools-version: 3` = IG Publisher) and from the registered feeds; `kerndatensatz-complete` records it at each BOM update.
- **Direction:** the IG Publisher builds the package (path 1 or 3). The Simplifier Bake is a phase-out path without a fixed date; Bake modules switch when they are touched anyway.
- **Open, for TF KDS / NUM-DIZ:** path 1 or 3, and whether there is one shared MII feed or one per module; whether the basis feed should keep carrying other modules.

## Consequences

- The pipeline supports all three paths for now (`COMMIT_FSH_GENERATED`, `publish-simplifier.yml`, `go-publish.yml`).
- Six of seven Bake modules currently build their guide and their package from two different sources.

## Evidence

[kerndatensatz-complete#4](https://github.com/medizininformatik-initiative/kerndatensatz-complete/pull/4); BOM 2027.0.0-ballot.19: 2 via feed, 12 uploaded, 7 Bake.

## Revisit when

TF KDS / NUM-DIZ decide on registration and the feed model.

## Amendments

- 2026-12-14: Release 2027 settles the path for the transition. For speed, the packages of the modules are published centrally by Thomas Debertshäuser: built with the IG Publisher and uploaded to Simplifier with the Simplifier CLI (path 3). The Simplifier package release page is no longer used (the end of the Bake path for new releases); the packages remain available on Simplifier. Exceptions: Base and Soziodemographische Daten release directly into the IG registry (path 1). The GitHub Release carries the package the IG Publisher built. After the 2027 release each module releases on its own through the release workflow. The feed model (one shared MII feed or one per module) stays open.
