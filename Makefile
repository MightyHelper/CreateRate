.PHONY: help build test pages e2e
.DEFAULT_GOAL := help

ESBUILD ?= ./node_modules/.bin/esbuild --alias:yaml=./node_modules/yaml/browser/index.js

node_modules/.bin/esbuild: package.json package-lock.json
	npm ci --no-audit --no-fund

node_modules/yaml/package.json: node_modules/.bin/esbuild
	npm ci --no-audit --no-fund

help:
	@printf '%s\n' \
	  'make build' \
	  'make test' \
	  'make e2e (first run: npx playwright install chromium after npm ci)' \
	  './build/create-rate.mjs recipes create:andesite_alloy' \
	  './build/create-rate.mjs time create:mixing/andesite_alloy --rpm 64' \
	  './build/create-rate.mjs rates plant.yaml' \
	  'cat plant.yaml | ./build/create-rate.mjs rates -' \
	  './build/create-rate.mjs terminal' \
	  './build/create-rate.mjs capacity create:mixing/andesite_alloy --rpm 64 --input minecraft:andesite=20 --input minecraft:iron_nugget=20 --target 10' \
	  './build/create-rate.mjs capacity create:compacting/andesite_from_flint --rpm 64 --input minecraft:flint=40 --input minecraft:gravel=20 --input fluid:minecraft:lava=2000 --target 10'

build: node_modules/.bin/esbuild node_modules/yaml/package.json
	mkdir -p build
	$(ESBUILD) src/cli.ts --bundle --platform=node --format=esm --banner:js='#!/usr/bin/env node' --outfile=build/create-rate.mjs
	chmod +x build/create-rate.mjs
	$(ESBUILD) src/export-recipes.ts --bundle --platform=node --format=esm --outfile=build/export-recipes.mjs
	node build/export-recipes.mjs
	$(ESBUILD) src/ui/index.ts --bundle --platform=browser --format=esm --outfile=build/ui.js
	$(ESBUILD) src/ui/recipe-chain-worker.ts --bundle --platform=browser --format=esm --outfile=build/recipe-chain-worker.js

test: node_modules/.bin/esbuild node_modules/yaml/package.json
	python3 tests/export-recipes.test.py
	mkdir -p build
	$(ESBUILD) tests/machine-bound.test.ts --bundle --platform=node --format=esm --outfile=build/machine-bound.test.mjs
	node build/machine-bound.test.mjs
	$(ESBUILD) tests/plant-editing.test.ts --bundle --platform=node --format=esm --outfile=build/plant-editing.test.mjs
	node build/plant-editing.test.mjs
	$(ESBUILD) tests/recipe-choices.test.ts --bundle --platform=node --format=esm --outfile=build/recipe-choices.test.mjs
	node build/recipe-choices.test.mjs
	$(ESBUILD) tests/architecture-rules.test.ts --bundle --platform=node --format=esm --outfile=build/architecture-rules.test.mjs
	node build/architecture-rules.test.mjs
	$(ESBUILD) tests/matching-gestures.test.ts --bundle --platform=node --format=esm --outfile=build/matching-gestures.test.mjs
	node build/matching-gestures.test.mjs
	$(ESBUILD) tests/plant-transfer.test.ts --bundle --platform=node --format=esm --outfile=build/plant-transfer.test.mjs
	node build/plant-transfer.test.mjs
	$(ESBUILD) tests/resource-picker.test.ts --bundle --platform=node --format=esm --outfile=build/resource-picker.test.mjs
	node build/resource-picker.test.mjs
	$(ESBUILD) tests/canvas-selection.test.ts --bundle --platform=node --format=esm --outfile=build/canvas-selection.test.mjs
	node build/canvas-selection.test.mjs
	$(ESBUILD) tests/selection-popover.test.ts --bundle --platform=node --format=esm --outfile=build/selection-popover.test.mjs
	node build/selection-popover.test.mjs
	$(ESBUILD) tests/constraint-units.test.ts --bundle --platform=node --format=esm --outfile=build/constraint-units.test.mjs
	node build/constraint-units.test.mjs
	$(ESBUILD) tests/nbt.test.ts --bundle --platform=node --format=esm --outfile=build/nbt.test.mjs
	node build/nbt.test.mjs
	$(ESBUILD) tests/legacy-fluid-repair.test.ts --bundle --platform=node --format=esm --outfile=build/legacy-fluid-repair.test.mjs
	node build/legacy-fluid-repair.test.mjs
	$(ESBUILD) tests/ui-reset.test.ts --bundle --platform=node --format=esm --outfile=build/ui-reset.test.mjs
	node build/ui-reset.test.mjs
	$(ESBUILD) tests/ui-history.test.ts --bundle --platform=node --format=esm --outfile=build/ui-history.test.mjs
	node build/ui-history.test.mjs
	$(ESBUILD) tests/blaze-burner-fuel.test.ts --bundle --platform=node --format=esm --outfile=build/blaze-burner-fuel.test.mjs
	node build/blaze-burner-fuel.test.mjs
	$(ESBUILD) src/cli.ts --bundle --platform=node --format=esm --outfile=build/cli-under-test.mjs
	@set -e; for suite in tests/cli-*.test.ts; do \
	  output="build/$$(basename "$$suite" .ts).mjs"; \
	  $(ESBUILD) "$$suite" --bundle --platform=node --format=esm --outfile="$$output"; \
	  node "$$output"; \
	done
	$(ESBUILD) tests/chain-golden.test.ts --bundle --platform=node --format=esm --outfile=build/chain-golden.test.mjs
	node build/chain-golden.test.mjs

pages: build
	mkdir -p build/site/src build/site/build build/site/data
	cp index.html build/site/index.html
	cp src/ui.css build/site/src/ui.css
	cp build/ui.js build/recipe-chain-worker.js build/browser-recipes.json build/site/build/
	cp -R data/item-icons build/site/data/
	if [ -f data/item-models.json.gz ]; then cp data/item-models.json.gz build/site/data/; fi

e2e: pages
	./node_modules/.bin/playwright test
