.PHONY: fmt-check validate test build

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

build:
	CGO_ENABLED=0 go build -o bin/openwarnings ./cmd/openwarnings
