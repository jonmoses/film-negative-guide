-- FngPreview with a fake clock, and FngRun (the Lightroom glue) driven end to end with the Lr*
-- namespaces stubbed. With FNG_LR_HELPER (path to a built fng-lr) and FNG_LR_JPEG (a negative
-- JPEG) set, the stubbed Lightroom runs the real helper on the real JPEG.
local t = ...
local P = require("FngPreview")

-- A JPEG header with a baseline SOF0 of w x h, enough for FngPreview.jpegSize.
local function fakeJpeg(w, h, salt)
	local function be(n)
		return string.char(math.floor(n / 256), n % 256)
	end
	return "\255\216" .. "\255\224" .. be(6) .. "JFIF" .. "\255\192" .. be(17) .. "\8" .. be(h) .. be(w)
		.. "\3" .. string.rep("\0", 9) .. "\255\217" .. (salt or "")
end

local function clock()
	local now = 0
	return function(s)
		now = now + s
	end, function()
		return now
	end
end

t.test("preview: jpeg size", function()
	local w, h = P.jpegSize(fakeJpeg(1024, 683))
	t.eq(w, 1024)
	t.eq(h, 683)
	t.eq(P.jpegSize("not a jpeg"), nil)
	t.eq(P.jpegSize(nil), nil)
	t.eq(P.jpegSize("\255\216\255\218\0\2"), nil)
end)

t.test("preview: waits past errors, small and stale previews", function()
	local sleep, now = clock()
	local answers = { { nil, "error loading thumb" }, { fakeJpeg(256, 171) }, { fakeJpeg(1024, 683, "old") }, { fakeJpeg(1024, 683, "new") } }
	local n = 0
	local jpeg, w, h = P.wait(function(cb)
		n = n + 1
		local a = answers[n]
		cb(a[1], a[2])
		cb(fakeJpeg(9, 9)) -- a second call of the callback is ignored
		return {}
	end, sleep, now, { notThis = fakeJpeg(1024, 683, "old") })
	t.eq(n, 4)
	t.eq(jpeg, fakeJpeg(1024, 683, "new"))
	t.eq(w, 1024)
	t.eq(h, 683)
end)

t.test("preview: times out", function()
	local sleep, now = clock()
	local jpeg, why = P.wait(function(cb)
		return {} -- never answers
	end, sleep, now, { timeout = 3 })
	t.eq(jpeg, nil)
	t.check(string.find(why, "preview not ready", 1, true) ~= nil, why)
	local sleep2, now2 = clock()
	local j2, why2 = P.wait(function(cb)
		cb(fakeJpeg(100, 80))
		return {}
	end, sleep2, now2, { timeout = 5 })
	t.eq(j2, nil)
	t.check(string.find(why2, "only 100 px", 1, true) ~= nil, why2)
end)

-- ---------------------------------------------------------------- Lightroom stubs

local CANNED = '{"version":1,"curves":{"red":[0,255,76,255,77,254,204,0,255,0],"green":[0,255,255,0],'
	.. '"blue":[0,255,255,0]},"crop":{"left":0.1,"top":0.1,"right":0.9,"bottom":0.9,"angle":0,'
	.. '"corners":[[0.1,0.1],[0.9,0.1],[0.9,0.9],[0.1,0.9]],"confidence":0.9},"frame_status":"auto","size":[1024,683],"notes":[]}'

local function newWorld(opts)
	opts = opts or {}
	local w = { applied = {}, dialogs = {}, commands = {}, written = {}, gates = 0, done = 0 }
	local tmp = os.getenv("TMPDIR") or "/tmp"
	local real = opts.realHelper
	local helperFile = real or "/plug/bin/mac/fng-lr"
	local stubs = {}
	stubs.LrApplication = {
		activeCatalog = function()
			return {
				getTargetPhotos = function()
					return w.photos
				end,
				withWriteAccessDo = function(_, name, fn, timeout)
					w.gates = w.gates + 1
					t.eq(name == "Film Negative Guide: Convert" or name == "Film Negative Guide: Remove Conversion", true, "undo name")
					t.check(type(timeout) == "table" and timeout.timeout > 0, "timeout params")
					fn()
					return "executed"
				end,
			}
		end,
	}
	stubs.LrDate = { currentTime = function()
		return os.time()
	end }
	stubs.LrDialogs = {
		message = function(m, info, style)
			w.dialogs[#w.dialogs + 1] = { m, info, style }
		end,
		attachErrorDialogToFunctionContext = function() end,
	}
	stubs.LrFileUtils = {
		exists = function(p)
			if p == helperFile then
				if opts.noHelper then
					return false
				end
				return "file"
			end
			local f = io.open(p, "rb")
			if f then
				f:close()
				return "file"
			end
			return false
		end,
		readFile = function(p)
			local f = assert(io.open(p, "rb"))
			local s = f:read("*a")
			f:close()
			return s
		end,
		delete = function(p)
			os.remove(p)
			return true
		end,
	}
	stubs.LrFunctionContext = {
		postAsyncTaskWithContext = function(_, fn)
			fn({})
		end,
	}
	stubs.LrPathUtils = { getStandardFilePath = function(which)
		t.eq(which, "temp")
		return tmp
	end }
	stubs.LrProgressScope = function(params)
		t.check(params.functionContext ~= nil and params.title ~= nil, "progress params")
		return {
			setCancelable = function() end,
			isCanceled = function()
				return w.cancelAfter ~= nil and w.done >= w.cancelAfter
			end,
			setCaption = function() end,
			setPortionComplete = function(_, a, b)
				w.done = a
				w.total = b
			end,
			done = function() end,
		}
	end
	stubs.LrTasks = {
		pcall = pcall,
		sleep = function() end,
		execute = function(cmd)
			w.commands[#w.commands + 1] = cmd
			if real then
				local code = os.execute(cmd)
				if code > 255 then
					code = code / 256
				end
				return code
			end
			if string.find(cmd, "xattr", 1, true) then
				return 0
			end
			if opts.helperFails then
				local errPath = string.match(cmd, "2> '([^']+)'")
				local f = io.open(errPath, "w")
				f:write("fng-lr: x.jpg: could not decode: broken\n")
				f:close()
				return 1
			end
			local outPath = string.match(cmd, "> '([^']+)' 2>")
			local f = io.open(outPath, "w")
			f:write(CANNED)
			f:close()
			return 0
		end,
	}
	_G.import = function(name)
		return assert(stubs[name], "no stub for " .. name)
	end
	_G._PLUGIN = { path = real and string.match(real, "^(.*)/bin/mac/fng%-lr$") or "/plug" }
	_G.WIN_ENV = false
	_G.MAC_ENV = true
	package.loaded.FngRun = nil
	w.run = require("FngRun")
	return w
end

local function photo(w, id, opts)
	opts = opts or {}
	local p = { localIdentifier = id, props = opts.props or {}, thumbs = 0 }
	function p:getFormattedMetadata(k)
		t.eq(k, "fileName")
		return "scan" .. id .. ".RAF"
	end
	function p:getRawMetadata(k)
		t.eq(k, "isVideo")
		return opts.video == true
	end
	function p:getDevelopSettings()
		return opts.dev or { ToneCurvePV2012 = { 0, 0, 255, 255 }, HasCrop = false, orientation = "AB" }
	end
	function p:requestJpegThumbnail(a, b, cb)
		t.eq(a, 1024)
		t.eq(b, 1024)
		self.thumbs = self.thumbs + 1
		if opts.jpeg then
			cb(opts.jpeg)
		else
			cb(fakeJpeg(1024, 683, tostring(self.thumbs)))
		end
		return {}
	end
	function p:applyDevelopSettings(s, name)
		t.eq(name == "Film Negative Guide: Convert" or name == "Film Negative Guide: Remove Conversion", true, "history name")
		w.applied[#w.applied + 1] = { photo = id, settings = s }
	end
	function p:setPropertyForPlugin(plugin, k, v)
		t.eq(plugin, _PLUGIN)
		self.props[k] = v
	end
	function p:getPropertyForPlugin(plugin, k)
		t.eq(plugin, _PLUGIN)
		return self.props[k]
	end
	return p
end

t.test("run: converts a fresh photo in one history step", function()
	local w = newWorld()
	local a = photo(w, 1)
	w.photos = { a }
	w.run.convert()
	t.eq(#w.applied, 1)
	local s = w.applied[1].settings
	t.eq(s.ToneCurvePV2012Red[3], 76)
	t.eq(s.HasCrop, true)
	t.near(s.CropLeft, 0.1, 1e-9, "left")
	t.eq(a.props.fngConverted, "1")
	t.eq(a.props.fngCropped, "1")
	t.eq(w.dialogs[1][1], "Converted 1 photo.")
	t.eq(w.dialogs[1][3], "info")
	t.check(string.find(w.commands[1], "xattr -d com.apple.quarantine '/plug/bin/mac/fng-lr'", 1, true) ~= nil, w.commands[1])
	t.check(string.find(w.commands[2], "^'/plug/bin/mac/fng%-lr' analyze '.-fng%-lr%-1%.jpg' %-%-json") ~= nil, w.commands[2])
	-- The temp files are gone.
	t.eq(io.open((os.getenv("TMPDIR") or "/tmp") .. "/fng-lr-1.jpg", "rb"), nil)
end)

t.test("run: a converted photo is reset first and measured on a fresh rendering", function()
	local w = newWorld()
	local a = photo(w, 2, { dev = { ToneCurvePV2012Red = { 0, 255, 255, 0 }, HasCrop = true, CropLeft = 0.2, orientation = "AB" } })
	w.photos = { a }
	w.run.convertNoCrop()
	t.eq(#w.applied, 2)
	t.eq(w.applied[1].settings.ToneCurveName2012, "Linear")
	t.eq(w.applied[2].settings.HasCrop, false)
	t.check(a.thumbs >= 2, "asked for a rendering before and after")
	t.eq(a.props.fngCropped, nil)
	t.check(string.find(w.commands[2], "--no-crop", 1, true) ~= nil, w.commands[2])
	t.eq(w.dialogs[1][1], "Converted 1 photo.")
end)

t.test("run: helper failure puts the photo back and is reported", function()
	local w = newWorld({ helperFails = true })
	local dev = { ToneCurvePV2012Red = { 0, 255, 255, 0 }, HasCrop = true, CropLeft = 0.2, orientation = "AB" }
	local a = photo(w, 3, { dev = dev })
	w.photos = { a, photo(w, 4, { video = true }) }
	w.run.convert()
	t.eq(#w.applied, 2)
	t.eq(w.applied[2].settings.ToneCurvePV2012Red, dev.ToneCurvePV2012Red)
	t.eq(w.applied[2].settings.CropLeft, 0.2)
	t.eq(a.props.fngConverted, nil)
	t.eq(w.dialogs[1][1], "Converted 0 photos, skipped 2.")
	t.check(string.find(w.dialogs[1][2], "scan3.RAF: x.jpg: could not decode: broken", 1, true) ~= nil, w.dialogs[1][2])
	t.check(string.find(w.dialogs[1][2], "scan4.RAF: video", 1, true) ~= nil, w.dialogs[1][2])
end)

t.test("run: missing helper stops with one message", function()
	local w = newWorld({ noHelper = true })
	w.photos = { photo(w, 5) }
	w.run.convert()
	t.eq(#w.applied, 0)
	t.eq(w.dialogs[1][3], "critical")
	t.check(string.find(w.dialogs[1][2], "/plug/bin/mac/fng-lr", 1, true) ~= nil)
end)

t.test("run: remove only touches photos the plug-in converted; cancel stops", function()
	local w = newWorld()
	local a = photo(w, 6, { props = { fngConverted = "1", fngCropped = "1", fngVersion = "1" } })
	local b = photo(w, 7, { props = { fngConverted = "1" } })
	local c = photo(w, 8)
	w.photos = { a, b, c }
	w.run.remove()
	t.eq(#w.applied, 2)
	t.eq(w.applied[1].settings.HasCrop, false)
	t.eq(w.applied[2].settings.HasCrop, nil)
	t.eq(a.props.fngConverted, nil)
	t.eq(w.dialogs[1][1], "Removed the conversion from 2 photos, skipped 1.")
	local w2 = newWorld()
	w2.photos = { photo(w2, 9), photo(w2, 10) }
	w2.cancelAfter = 1
	w2.run.convert()
	t.eq(#w2.applied, 1)
	t.eq(w2.dialogs[1][1], "Converted 1 photo (canceled).")
end)

local realHelper, realJpeg = os.getenv("FNG_LR_HELPER"), os.getenv("FNG_LR_JPEG")
if realHelper and realJpeg then
	t.test("run: real helper on a real JPEG", function()
		local f = assert(io.open(realJpeg, "rb"))
		local bytes = f:read("*a")
		f:close()
		local w = newWorld({ realHelper = realHelper })
		local a = photo(w, 11, { jpeg = bytes })
		w.photos = { a }
		w.run.convert()
		t.eq(#w.applied, 1, w.dialogs[1] and (w.dialogs[1][1] .. " " .. w.dialogs[1][2]))
		local s = w.applied[1].settings
		t.check(#s.ToneCurvePV2012Red >= 32, "red curve")
		print(string.format("  real helper: %s; crop %s L%.3f T%.3f R%.3f B%.3f angle %.2f", w.dialogs[1][1],
			tostring(s.HasCrop), s.CropLeft, s.CropTop, s.CropRight, s.CropBottom, s.CropAngle))
	end)
end
