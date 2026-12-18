# Check the behavior that matters

- Translate each material requirement into an observable result. Prefer an executable assertion over a confidence estimate. For a regression, show that the check distinguishes the original failure from the fix when feasible.
- Change one relevant condition at a time. Include a control that would catch a misleading pass. For example, if a cache should skip duplicate work, repeat an identical input and then change a dependency; check both the hit and the invalidation.
- Inspect the final outcome, including skipped cases and background job completion. A successful invocation, empty suite, or generated report alone does not establish the claim.
- Recheck the affected behavior on the integrated version. If a required environment is unavailable, report the narrower result actually obtained and the missing check. Do not silently substitute a mock for an end-to-end test.
