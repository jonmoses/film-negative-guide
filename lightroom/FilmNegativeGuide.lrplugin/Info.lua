--[[ Film Negative Guide for Lightroom Classic.
Converts selected negative scans in place: per-channel inverted tone curves and a crop on the
photo's own develop settings. No new file is made; Lightroom's History can undo it. ]]

return {
	LrSdkVersion = 6.0,
	LrSdkMinimumVersion = 6.0,
	LrToolkitIdentifier = "com.filmnegativeguide.fng.lightroom",
	LrPluginName = "Film Negative Guide",

	LrMetadataProvider = "FngMetadata.lua",

	-- Library > Plug-in Extras
	LrLibraryMenuItems = {
		{ title = "Convert Negatives", file = "FngMenuConvert.lua", enabledWhen = "photosSelected" },
		{ title = "Convert Negatives (no crop)", file = "FngMenuConvertNoCrop.lua", enabledWhen = "photosSelected" },
		{ title = "Remove Conversion", file = "FngMenuRemove.lua", enabledWhen = "photosSelected" },
	},

	-- File > Plug-in Extras
	LrExportMenuItems = {
		{ title = "Convert Negatives", file = "FngMenuConvert.lua", enabledWhen = "photosSelected" },
		{ title = "Convert Negatives (no crop)", file = "FngMenuConvertNoCrop.lua", enabledWhen = "photosSelected" },
		{ title = "Remove Conversion", file = "FngMenuRemove.lua", enabledWhen = "photosSelected" },
	},

	VERSION = { major = 0, minor = 1, revision = 0, build = 0, display = "0.1.0" },
}
