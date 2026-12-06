--[[ The plugin's own per-photo fields. No titles, so they do not appear in the Metadata
panel: they only let Remove Conversion and re-runs know what the plugin did. ]]

return {
	metadataFieldsForPhotos = {
		-- "1" once converted, nil after Remove Conversion.
		{ id = "fngConverted", dataType = "string" },
		-- The helper's output version used for the conversion.
		{ id = "fngVersion", dataType = "string" },
		-- "1" when the plugin set the crop.
		{ id = "fngCropped", dataType = "string" },
	},
	schemaVersion = 1,
}
