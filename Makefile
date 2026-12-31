PREFIX ?= $(HOME)/.local
BINDIR ?= $(PREFIX)/bin

.PHONY: help install uninstall ui-build ui-check ui-dev test lint check

help:
	@printf "Available targets:\n"
	@printf "  make install    Symlink bin/agy-conversations into %s\n" "$(BINDIR)"
	@printf "  make uninstall  Remove the symlink from %s if it points here\n" "$(BINDIR)"
	@printf "  make ui-build   Install UI dependencies (frozen lockfile) and build ui/dist\n"
	@printf "  make ui-check   Type-check and lint the Svelte 5 UI\n"
	@printf "  make ui-dev     Start the Vite development server for the UI\n"
	@printf "  make test       Run Python unit and integration tests\n"
	@printf "  make lint       Validate Python syntax for bin/agy-conversations\n"
	@printf "  make check      Run lint, test, ui-build, and ui-check\n"

install:
	mkdir -p "$(BINDIR)"
	@if [ -L "$(BINDIR)/agy-conversations" ]; then rm "$(BINDIR)/agy-conversations"; fi
	ln -sfn "$(CURDIR)/bin/agy-conversations" "$(BINDIR)/agy-conversations"
	@if [ ! -d "$(CURDIR)/ui/dist" ]; then \
		printf "Note: ui/dist not found — run 'make ui-build' now, or 'agy-conversations ui' will auto-build it on launch.\n"; \
	fi

uninstall:
	@if [ -L "$(BINDIR)/agy-conversations" ] && [ "$$(readlink "$(BINDIR)/agy-conversations")" = "$(CURDIR)/bin/agy-conversations" ]; then \
		rm "$(BINDIR)/agy-conversations"; \
		printf "Removed %s/agy-conversations\n" "$(BINDIR)"; \
	else \
		printf "Nothing to remove: %s/agy-conversations does not point to %s/bin/agy-conversations\n" "$(BINDIR)" "$(CURDIR)"; \
	fi

ui-build:
	pnpm --dir ui install --frozen-lockfile
	pnpm --dir ui build

ui-check:
	pnpm --dir ui check

ui-dev:
	pnpm --dir ui dev

test:
	python3 -m unittest discover -s tests -v

lint:
	python3 -B -c 'import ast; ast.parse(open("bin/agy-conversations", encoding="utf-8").read(), filename="bin/agy-conversations")'

check: lint test ui-build ui-check
