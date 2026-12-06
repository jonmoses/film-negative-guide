import "@testing-library/jest-dom/vitest";
import { beforeEach } from "vitest";
import { setPlatform } from "./lib/platform";

// jsdom's user agent names no desktop platform; tests run as macOS unless they switch.
beforeEach(() => setPlatform("macos"));
