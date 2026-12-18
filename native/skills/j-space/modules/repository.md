# Trace the affected slice

Start from the behavior to change. Trace its entry point, owning implementation, direct consumers and relevant tests. For shared contracts, inspect reverse consumers, stored formats, defaults, and generated outputs only where the change can affect them.

Before editing, inspect the current tree and preserve unrelated work. Distinguish source files from generated or installed copies. If runtime behavior differs from source, check which revision or build the host actually loads.

Validate the narrow change first, then test across affected boundaries. For example, a renamed option needs a caller check and an old-configuration test, not just a parser unit test. Inspect the final diff for unintended changes. After a branch switch or external edit, compare the relevant files again before reusing prior test results.
