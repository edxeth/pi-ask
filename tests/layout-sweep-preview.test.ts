import test from "node:test";
import { fixtures, sweep } from "./fixtures/layout-sweep.ts";

// Sweep (see the fixture module): widths 2-60, form heights 1-20, every scroll offset, ANSI preview text.
const fixture = fixtures()[1];

test(`layout sweep keeps lines in width, frames in budget and every token reachable: ${fixture?.name}`, () => {
	if (!fixture) {
		throw new Error("layout sweep: fixture 1 is missing");
	}

	sweep(fixture);
});
