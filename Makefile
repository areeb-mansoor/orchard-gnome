# SPDX-FileCopyrightText: 2026 Orchard contributors
# SPDX-License-Identifier: GPL-3.0-or-later
# Orchard: how to build and check it. See CONTRIBUTING.md.
PY := python3
# the maintainer's own checks against the PC the look was made on; not part of the project
OWN := $(wildcard ../private/tools)

.PHONY: package build guard test verify clean
package: build    ## the installable package, in dist-package/
	$(PY) tools/bundle.py
build:            ## our own extensions, in dist/
	$(PY) tools/build.py
guard:            ## refuse files and personal data that must not be published
	$(PY) tools/guard.py
test:             ## the quick tests, no desktop needed
	$(PY) -m compileall -q tools theme installer extras
	gjs -m tests/widgets/layout.js
	gjs -m tests/widgets/logic.js
	$(PY) extras/claude-usage/test_statusline.py
verify: guard test package     ## everything that must be green before a commit
	$(if $(OWN),$(PY) $(OWN)/parity.py && $(PY) $(OWN)/compare.py)
clean:
	rm -rf dist dist-package
