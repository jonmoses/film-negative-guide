--[[ Where the fng-lr helper lives and how to run it. Pure Lua 5.1, no Lightroom calls:
the platform and paths are passed in, so this is tested outside Lightroom.

macOS: <plugin>/bin/mac/fng-lr, run through /bin/sh, paths in single quotes.
Windows: <plugin>\bin\win\fng-lr.exe, run through cmd.exe, paths in double quotes, and the
whole command line wrapped in one more pair of double quotes, because `cmd /c` strips the
first and last quote of a line that starts with a quote.
]]

local FngHelper = {}

-- Joins path parts with the platform's separator, without doubling one already there.
function FngHelper.join(isWindows, ...)
	local sep = isWindows and "\\" or "/"
	local out = nil
	for _, part in ipairs({ ... }) do
		if out == nil then
			out = part
		else
			local last = string.sub(out, -1)
			if last == "/" or last == "\\" then
				out = out .. part
			else
				out = out .. sep .. part
			end
		end
	end
	return out
end

function FngHelper.helperPath(pluginPath, isWindows)
	if isWindows then
		return FngHelper.join(true, pluginPath, "bin", "win", "fng-lr.exe")
	end
	return FngHelper.join(false, pluginPath, "bin", "mac", "fng-lr")
end

-- One argument, quoted for the platform's shell.
function FngHelper.quote(s, isWindows)
	if isWindows then
		-- Windows file names cannot contain a double quote.
		return '"' .. s .. '"'
	end
	return "'" .. string.gsub(s, "'", "'\\''") .. "'"
end

-- The command line that analyzes `jpegPath`, writing the JSON to `outPath` and the error
-- line to `errPath`.
function FngHelper.analyzeCommand(helper, jpegPath, outPath, errPath, noCrop, isWindows)
	local q = function(s)
		return FngHelper.quote(s, isWindows)
	end
	local parts = { q(helper), "analyze", q(jpegPath) }
	if noCrop then
		parts[#parts + 1] = "--no-crop"
	end
	parts[#parts + 1] = "--json"
	parts[#parts + 1] = ">"
	parts[#parts + 1] = q(outPath)
	parts[#parts + 1] = "2>"
	parts[#parts + 1] = q(errPath)
	local line = table.concat(parts, " ")
	if isWindows then
		return '"' .. line .. '"'
	end
	return line
end

-- macOS only: makes sure the helper is executable and not quarantined by a download.
-- Failures are ignored (the attribute is usually absent).
function FngHelper.prepareCommand(helper, isWindows)
	if isWindows then
		return nil
	end
	local q = FngHelper.quote(helper, false)
	return "chmod +x " .. q .. " 2>/dev/null; xattr -d com.apple.quarantine " .. q .. " 2>/dev/null; true"
end

-- Unique temp file names for one photo: the JPEG, the JSON and the error line.
function FngHelper.tempFiles(tempDir, isWindows, tag)
	local base = "fng-lr-" .. tostring(tag)
	return {
		jpeg = FngHelper.join(isWindows, tempDir, base .. ".jpg"),
		out = FngHelper.join(isWindows, tempDir, base .. ".json"),
		err = FngHelper.join(isWindows, tempDir, base .. ".err"),
	}
end

-- The first line of the helper's error output, trimmed, or a fallback naming the exit code.
function FngHelper.errorLine(errText, exitCode)
	local line = errText and string.match(errText, "^%s*([^\r\n]+)") or nil
	if line and line ~= "" then
		line = string.gsub(line, "^fng%-lr:%s*", "")
		return line
	end
	return "the helper stopped with exit code " .. tostring(exitCode)
end

return FngHelper
