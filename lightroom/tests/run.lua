-- Tests for the plugin's pure Lua modules, run outside Lightroom:
--   luajit lightroom/tests/run.lua
-- No Lr* namespace is loaded by the modules under test; the glue modules are checked for
-- syntax only (luajit -bl), and for loading with the Lr* namespaces stubbed.

local here = string.match(arg[0], "^(.*)[/\\]") or "."
local pluginDir = here .. "/../FilmNegativeGuide.lrplugin"
package.path = pluginDir .. "/?.lua;" .. package.path

local passed, failed = 0, 0
local current = "?"

local function check(cond, msg)
	if not cond then
		error((msg or "check failed"), 2)
	end
end

local function eq(a, b, msg)
	if a ~= b then
		error((msg or "") .. ": expected " .. tostring(b) .. ", got " .. tostring(a), 2)
	end
end

local function near(a, b, tol, msg)
	if type(a) ~= "number" or math.abs(a - b) > tol then
		error((msg or "") .. ": expected " .. tostring(b) .. " +- " .. tostring(tol) .. ", got " .. tostring(a), 2)
	end
end

local function test(name, fn)
	current = name
	local ok, e = pcall(fn)
	if ok then
		passed = passed + 1
	else
		failed = failed + 1
		print("FAIL " .. name .. ": " .. tostring(e))
	end
end

local suites = { "test_json", "test_helper", "test_tally", "test_settings", "test_glue" }
for _, s in ipairs(suites) do
	local f = assert(loadfile(here .. "/" .. s .. ".lua"))
	f({ test = test, check = check, eq = eq, near = near, pluginDir = pluginDir })
end

print(string.format("lua tests: %d passed, %d failed", passed, failed))
if failed > 0 then
	os.exit(1)
end
