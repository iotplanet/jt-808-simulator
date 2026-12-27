#!/usr/bin/env python3
"""Historical shared-workspace verifier, replaced by account/project acceptance.

See docs/validation/verification.md for the recorded results of its original version.
This guard deliberately contacts no existing user deployment.
"""
import sys

sys.exit(
    "This historical verifier uses the retired shared-workspace API. "
    "Use playwright.projects.config.ts and scripts/project-soak.py; "
    "see docs/validation/project-workbench.md. No service was contacted."
)
