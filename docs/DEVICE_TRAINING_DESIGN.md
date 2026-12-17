# Opt-in device contributions: design only

Status: **not implemented**. Atlas does not currently train on users' devices. A 10B base model cannot be pretrained simply by adding independent 1B layers daily; its layers interact, and training needs coordinated compute, data and checkpointing. Colab sessions can continue a run only with a complete, validated training-state checkpoint and sufficient hardware. The current trainer does not provide exact continuation.

## Proposed limited experiment

Test small, separately versioned adapters on an already trained base, not distributed pretraining of a 10B model. Compare against a server-only baseline on held-out data before considering deployment. Client contributions can be noisy, poisoned, stale or incompatible; successful aggregation is not proof of model quality. Never automatically deploy an aggregated update.

## Consent and control

- Disabled by default; explicit informed opt-in per device, with plain-language disclosure of compute, electricity, network, battery and privacy implications. Chat use must not depend on joining.
- A visible indicator with immediate pause/stop, opt-out, and deletion controls. Do not collect chats, files or personal information for training without separate, specific consent. Exclude secrets; minimize telemetry and retention.
- Default to idle and plugged-in operation with thermal, memory, battery and foreground-activity safeguards. Stop on logout, consent withdrawal, overheating, failure or network disconnection. Never hide processes.
- The requested 35% is a **target ceiling**, not a guaranteed fraction of total computer power. CPU usage can be limited using OS-supported controls in an audited native worker; browser scheduling and GPU usage do not offer reliable cross-platform hard percentage caps. Measure and report what is actually enforceable; fail closed if limits cannot be enforced. No covert mining or background execution.

## Security and privacy requirements

Use signed jobs and authenticated transport, narrowly scoped credentials, isolation, bounded downloads/uploads and resource quotas. Keep training inputs local unless separately authorized. Model updates can leak information: assess privacy leakage, provide retention/deletion policies, and investigate secure aggregation and differential privacy; neither should be advertised as implemented or as a complete privacy guarantee. Verify versions, reject malformed updates, rate-limit clients, audit events without secrets, and test resilience against poisoned updates and sybil clients. Publish results and obtain security review before a pilot.

## Delivery gates

1. Define dataset rights, consent, threat model and device requirements.
2. Prototype a small opt-in native worker and verify OS-level limits and cancellation on each supported platform.
3. Evaluate privacy, poisoning resistance, aggregation and model quality on held-out data.
4. Conduct a small voluntary pilot, then independently review before any wider release.
