# Convenience targets (Git Bash / macOS / Linux). Windows without make: use the npm scripts directly.
.PHONY: install dev up down seed test coverage eval loadtest lint typecheck build

install:   ; npm install
dev:       ; npm run dev
up:        ; docker compose up --build -d
down:      ; docker compose down
seed:      ; npm run seed
test:      ; npm test
coverage:  ; npm run test:coverage
eval:      ; npm run eval
loadtest:  ; npm run loadtest
lint:      ; npm run lint
typecheck: ; npm run typecheck
build:     ; npm run build
