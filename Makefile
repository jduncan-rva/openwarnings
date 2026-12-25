.PHONY: fmt-check validate test build worker-test worker-check-taxonomy

fmt-check:
	@unformatted="$$(gofmt -l .)"; \
	if [ -n "$$unformatted" ]; then \
		echo "Unformatted Go files:"; \
		echo "$$unformatted"; \
		exit 1; \
	fi

validate:
	go run ./cmd/openwarnings validate

test: fmt-check
	go vet ./...
	CGO_ENABLED=0 go test ./...

worker-test:
	node --test worker/test/*.test.js

worker-check-taxonomy:
	@tmp="$$(mktemp -d)"; \
	trap 'rm -rf "$$tmp"' EXIT; \
	go run ./cmd/openwarnings distill --contributions contributions --out "$$tmp" >/dev/null; \
	go run ./cmd/openwarnings pack --works "$$tmp/works.jsonl" --out "$$tmp" >/dev/null; \
	diff -u worker/src/taxonomy.json "$$tmp/taxonomy.json"

build:
	CGO_ENABLED=0 go build -o bin/openwarnings ./cmd/openwarnings
