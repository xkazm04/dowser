# Running in Docker

Build the image and start it, with the database on a named volume:

```sh
docker build -t pebble-shop .
docker run -p 3000:3000 -e PEBBLE_DB=/data/pebble.db -v pebble-data:/data pebble-shop
```

Then open http://localhost:3000.
