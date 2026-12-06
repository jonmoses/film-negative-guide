--[[ Waiting for Lightroom's JPEG rendering of a photo. Pure Lua 5.1: the Lightroom calls are
passed in, so the waiting rules are tested outside Lightroom.

photo:requestJpegThumbnail(w, h, callback) may answer with a small or stale cached preview,
or fail at once ("error loading thumb") while Lightroom renders; its returned request object
must be held until the callback has run. FngPreview.wait asks again until it gets a JPEG at
least `minEdge` pixels on its long edge that is different from `notThis` (the rendering from
before the neutral settings were applied), or the time runs out.
]]

local FngPreview = {}

FngPreview.MIN_EDGE = 512
FngPreview.REQUEST_EDGE = 1024
FngPreview.TIMEOUT = 20
FngPreview.POLL = 0.25
FngPreview.RETRY = 1.0

-- Width and height of a JPEG from its start-of-frame marker, or nil.
function FngPreview.jpegSize(bytes)
	if type(bytes) ~= "string" or string.byte(bytes, 1) ~= 0xFF or string.byte(bytes, 2) ~= 0xD8 then
		return nil
	end
	local i = 3
	local n = string.len(bytes)
	while i + 3 <= n do
		if string.byte(bytes, i) ~= 0xFF then
			return nil
		end
		local marker = string.byte(bytes, i + 1)
		if marker == 0xFF then
			i = i + 1
		elseif marker == 0xD8 or marker == 0x01 or (marker >= 0xD0 and marker <= 0xD7) then
			i = i + 2
		else
			local len = string.byte(bytes, i + 2) * 256 + string.byte(bytes, i + 3)
			-- SOF0..SOF15 except DHT (C4), JPG (C8) and DAC (CC).
			if marker >= 0xC0 and marker <= 0xCF and marker ~= 0xC4 and marker ~= 0xC8 and marker ~= 0xCC then
				if i + 8 > n then
					return nil
				end
				local h = string.byte(bytes, i + 5) * 256 + string.byte(bytes, i + 6)
				local w = string.byte(bytes, i + 7) * 256 + string.byte(bytes, i + 8)
				return w, h
			end
			if marker == 0xDA then
				return nil
			end
			i = i + 2 + len
		end
	end
	return nil
end

--[[ Waits for a usable rendering.
  request(callback): starts one request and returns its holder; callback(jpeg, err).
  sleep(seconds), now(): Lightroom's LrTasks.sleep and a clock in seconds.
  opts: minEdge, timeout, notThis.
Returns jpeg, width, height; or nil and a reason. ]]
function FngPreview.wait(request, sleep, now, opts)
	opts = opts or {}
	local minEdge = opts.minEdge or FngPreview.MIN_EDGE
	local deadline = now() + (opts.timeout or FngPreview.TIMEOUT)
	local lastReason = "preview not ready"
	while now() < deadline do
		local answer = nil
		local holder = request(function(jpeg, err)
			if answer == nil then
				answer = { jpeg = jpeg, err = err }
			end
		end)
		while answer == nil and now() < deadline do
			sleep(FngPreview.POLL)
		end
		holder = nil -- released only once the callback has run or the time is up
		if answer == nil then
			break
		end
		if answer.jpeg then
			local w, h = FngPreview.jpegSize(answer.jpeg)
			if not w then
				lastReason = "preview is not a JPEG"
			elseif math.max(w, h) < minEdge then
				lastReason = "preview not ready (only " .. tostring(math.max(w, h)) .. " px)"
			elseif opts.notThis ~= nil and answer.jpeg == opts.notThis then
				lastReason = "preview not refreshed"
			else
				return answer.jpeg, w, h
			end
		else
			lastReason = "preview not ready" .. (answer.err and (" (" .. tostring(answer.err) .. ")") or "")
		end
		sleep(FngPreview.RETRY)
	end
	return nil, lastReason
end

return FngPreview
