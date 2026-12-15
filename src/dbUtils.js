var tedious = require('tedious');
var Connection = tedious.Connection;
var Request = tedious.Request;
var TYPES = tedious.TYPES;


exports.TYPES = TYPES;

// Builds a tedious Connection using the configuration shape required by
// tedious >= 4 (credentials live under `authentication.options`).
function createConnection(config) {
	return new Connection({
		server: config.server,
		authentication: {
			type: 'default',
			options: {
				userName: config.username,
				password: config.password
			}
		},
		options: {
			database: config.database,
			connectTimeout: 30 * 1000,
			requestTimeout: 30 * 1000,
			// Let callers control encryption and any other connection options,
			// e.g. { encrypt: true, trustServerCertificate: true }.
			...config.options
		}
	});
}

function addParameters(req, command) {
	if (command.parms) {
		command.parms.forEach(p => req.addParameter(p.name, p.type, p.value));
	}
}

exports.executeSql = function (config, command, rowCallback, requestCallback, errorCallback) {

	var connection = createConnection(config);

	connection.on('connect', function (err) {
		if (err) {
			errorCallback(err.name + ': ' + err.message + '\r\n[' + err.code + ']');
			connection.close();
			return;
		}

		var req = new Request(command.sql, function (err, rowCount) {
			if (err) {
				errorCallback(err);
			} else {
				requestCallback(rowCount);
			}
			connection.close();
		});

		addParameters(req, command);

		req.on('row', function (columns) {
			rowCallback(columns);
		});

		connection.execSql(req);
	});

	// Tedious >= 2.1 requires connect() to be called explicitly; otherwise the
	// 'connect' event never fires.
	connection.connect();
};



exports.executeSqlFmtOnly = function (config, command, columnMetadataCallback, requestCallback, errorCallback) {

	var connection = createConnection(config);

	connection.on('connect', function (err) {
		if (err) {
			errorCallback(err.name + ': ' + err.message + '\r\n[' + err.code + ']');
			connection.close();
			return;
		}

		var req = new Request(
			`SET FMTONLY ON; ${command.sql}; SET FMTONLY OFF;`,
			function (err, rowCount) {
				if (err) {
					errorCallback(err);
				} else {
					requestCallback(rowCount);
				}
				connection.close();
			});

		addParameters(req, command);

		req.on('columnMetadata', function (columns) {
			columnMetadataCallback(columns);
		});

		connection.execSql(req);
	});

	// Tedious >= 2.1 requires connect() to be called explicitly; otherwise the
	// 'connect' event never fires.
	connection.connect();
};