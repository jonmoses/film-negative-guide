--[[ The Lightroom side of the menu commands: thin glue around the pure modules.

Per photo (Convert):
  1. If the photo is not already neutral (linear curves, no crop): remember its rendering,
     then apply the neutral base, so the measurement sees the negative itself and its whole
     area. On a fresh photo this step is skipped, so a conversion is one history step.
  2. Wait for Lightroom's JPEG rendering (FngPreview), outside any write gate.
  3. Write it to a temp file, run the helper, read its JSON, delete the temp files.
  4. Apply the curves and crop, and mark the photo, in one write gate.
  If a step after 1 fails, the curves and crop from before step 1 are put back.
]]

local LrApplication = import("LrApplication")
local LrDate = import("LrDate")
local LrDialogs = import("LrDialogs")
local LrFileUtils = import("LrFileUtils")
local LrFunctionContext = import("LrFunctionContext")
local LrPathUtils = import("LrPathUtils")
local LrProgressScope = import("LrProgressScope")
local LrTasks = import("LrTasks")

local FngHelper = require("FngHelper")
local FngJson = require("FngJson")
local FngPreview = require("FngPreview")
local FngSettings = require("FngSettings")
local FngTally = require("FngTally")

local FngRun = {}

local UNDO_CONVERT = "Film Negative Guide: Convert"
local UNDO_REMOVE = "Film Negative Guide: Remove Conversion"
local WRITE_TIMEOUT = { timeout = 30 }

local function nameOf(photo)
	local ok, name = LrTasks.pcall(function()
		return photo:getFormattedMetadata("fileName")
	end)
	if ok and name and name ~= "" then
		return name
	end
	return "photo " .. tostring(photo.localIdentifier)
end

-- Runs `fn` in a catalog write gate; returns true, or false and a reason.
local function write(catalog, undoName, fn)
	local ok, result = LrTasks.pcall(function()
		return catalog:withWriteAccessDo(undoName, fn, WRITE_TIMEOUT)
	end)
	if not ok then
		return false, tostring(result)
	end
	if result == "aborted" then
		return false, "the catalog was busy"
	end
	return true
end

local function rendering(photo, notThis, timeout)
	return FngPreview.wait(function(callback)
		return photo:requestJpegThumbnail(FngPreview.REQUEST_EDGE, FngPreview.REQUEST_EDGE, callback)
	end, LrTasks.sleep, LrDate.currentTime, { notThis = notThis, timeout = timeout })
end

local function writeBytes(path, bytes)
	local f, err = io.open(path, "wb")
	if not f then
		return false, err
	end
	f:write(bytes)
	f:close()
	return true
end

local function readText(path)
	if LrFileUtils.exists(path) == "file" then
		return LrFileUtils.readFile(path)
	end
	return nil
end

-- Runs the helper on one JPEG. Returns the checked result, or nil and a reason.
local function analyze(helper, jpeg, tag, noCrop)
	local files = FngHelper.tempFiles(LrPathUtils.getStandardFilePath("temp"), WIN_ENV == true, tag)
	local ok, err = writeBytes(files.jpeg, jpeg)
	if not ok then
		return nil, "could not write a temp file: " .. tostring(err)
	end
	local code = LrTasks.execute(FngHelper.analyzeCommand(helper, files.jpeg, files.out, files.err, noCrop, WIN_ENV == true))
	local out, errText = readText(files.out), readText(files.err)
	for _, p in pairs(files) do
		LrFileUtils.delete(p)
	end
	if code ~= 0 then
		return nil, FngHelper.errorLine(errText, code)
	end
	local result, why = FngJson.decode(out)
	if result == nil then
		return nil, why or "the helper printed nothing"
	end
	return FngSettings.checkResult(result)
end

-- Converts one photo. Returns true and whether it was cropped, or false and a reason.
local function convertOne(catalog, photo, helper, noCrop)
	if photo:getRawMetadata("isVideo") then
		return false, "video"
	end
	local dev = photo:getDevelopSettings()
	local restore = nil
	local before = nil
	if not FngSettings.isNeutral(dev) then
		before = rendering(photo, nil, 5)
		restore = FngSettings.restoreFrom(dev)
		local ok, why = write(catalog, UNDO_CONVERT, function()
			photo:applyDevelopSettings(FngSettings.neutral(true), UNDO_CONVERT)
		end)
		if not ok then
			return false, why
		end
	end
	local function fail(why)
		if restore then
			write(catalog, UNDO_CONVERT, function()
				photo:applyDevelopSettings(restore, UNDO_CONVERT)
			end)
		end
		return false, why
	end
	local jpeg, w, h = rendering(photo, before)
	if not jpeg then
		return fail(w)
	end
	local result, why = analyze(helper, jpeg, tostring(photo.localIdentifier), noCrop)
	if not result then
		return fail(why)
	end
	local settings, cropped = FngSettings.conversion(result, w, h, dev and dev.orientation, noCrop)
	local ok, werr = write(catalog, UNDO_CONVERT, function()
		photo:applyDevelopSettings(settings, UNDO_CONVERT)
		photo:setPropertyForPlugin(_PLUGIN, "fngConverted", "1")
		photo:setPropertyForPlugin(_PLUGIN, "fngVersion", tostring(result.version))
		photo:setPropertyForPlugin(_PLUGIN, "fngCropped", cropped and "1" or nil)
	end)
	if not ok then
		return fail(werr)
	end
	return true, cropped or noCrop
end

local function removeOne(catalog, photo)
	if photo:getRawMetadata("isVideo") then
		return false, "video"
	end
	if photo:getPropertyForPlugin(_PLUGIN, "fngConverted") ~= "1" then
		return false, "not converted by this plug-in"
	end
	local cropped = photo:getPropertyForPlugin(_PLUGIN, "fngCropped") == "1"
	local ok, why = write(catalog, UNDO_REMOVE, function()
		photo:applyDevelopSettings(FngSettings.removal(cropped), UNDO_REMOVE)
		photo:setPropertyForPlugin(_PLUGIN, "fngConverted", nil)
		photo:setPropertyForPlugin(_PLUGIN, "fngVersion", nil)
		photo:setPropertyForPlugin(_PLUGIN, "fngCropped", nil)
	end)
	if not ok then
		return false, why
	end
	return true, nil
end

-- Finds the helper and prepares it; returns its path, or nil and a message.
local function findHelper()
	local helper = FngHelper.helperPath(_PLUGIN.path, WIN_ENV == true)
	if LrFileUtils.exists(helper) ~= "file" then
		return nil, "The helper program is missing from the plug-in folder:\n" .. helper
	end
	local prepare = FngHelper.prepareCommand(helper, WIN_ENV == true)
	if prepare then
		LrTasks.execute(prepare)
	end
	return helper
end

local function run(mode)
	LrFunctionContext.postAsyncTaskWithContext("Film Negative Guide", function(context)
		LrDialogs.attachErrorDialogToFunctionContext(context)
		local catalog = LrApplication.activeCatalog()
		local photos = catalog:getTargetPhotos()
		local helper = nil
		if mode ~= "remove" then
			local why
			helper, why = findHelper()
			if not helper then
				LrDialogs.message("Film Negative Guide", why, "critical")
				return
			end
		end
		local removing = mode == "remove"
		local tally = FngTally.new(removing and "Removed the conversion from" or "Converted")
		local progress = LrProgressScope({
			title = removing and "Removing negative conversion" or "Converting negatives",
			functionContext = context,
		})
		progress:setCancelable(true)
		for i, photo in ipairs(photos) do
			if progress:isCanceled() then
				tally.canceled = true
				break
			end
			local name = nameOf(photo)
			progress:setCaption(name)
			local ok, done, detail = LrTasks.pcall(function()
				if removing then
					return removeOne(catalog, photo)
				end
				return convertOne(catalog, photo, helper, mode == "convertNoCrop")
			end)
			if not ok then
				tally:skip(name, tostring(done))
			elseif done then
				tally:converted(name, (not removing) and detail or nil)
			else
				tally:skip(name, tostring(detail))
			end
			progress:setPortionComplete(i, #photos)
		end
		progress:done()
		local head, body = tally:message()
		LrDialogs.message(head, body, "info")
	end)
end

function FngRun.convert()
	run("convert")
end

function FngRun.convertNoCrop()
	run("convertNoCrop")
end

function FngRun.remove()
	run("remove")
end

return FngRun
