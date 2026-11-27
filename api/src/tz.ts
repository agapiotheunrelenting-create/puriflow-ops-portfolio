/* v164 (§93 D5): the API ran on UTC while the office app's own code, run on the server for the rental months and the
   owing, works on the local clock, so between 22:00 and midnight UTC a figure could read as the next day's. Pinned to
   South Africa before any other module reads a date (this file is the first import of server.ts). An environment
   that sets TZ itself is left as it is. */
if (!process.env.TZ) process.env.TZ = 'Africa/Johannesburg';
