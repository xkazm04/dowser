# Storefront API

All endpoints take and return JSON. A session cookie (`sid`) is set on the first request.

## `GET /products`

The catalogue, sorted by name. `?category=<slug>` narrows it to one category. An empty
category answers with `results: []` and an `empty` object holding links back to the shop.

## `GET /search?q=<text>`

Products whose name contains the text. Add `&suggest=1` for up to 5 name suggestions.

## `POST /cart`

Adds a product to the cart. The request body and an example are in the OpenAPI spec
([openapi.yaml](../openapi.yaml)). Answers `201 {"ok": true, "count": <items in cart>}`, or `409`
when the cart is full.

## `POST /checkout/payment`

Charges the card and places the order. Answers `{"ok": true, "orderId": <id>}`.

## `POST /wishlist`

Saves a product for later (signed-in customers): `{"sku": "MUG-01"}`. Answers
`{"ok": true, "message": "..."}`, or `401` when nobody is signed in.

## `GET /wishlist`

The signed-in customer's saved products, newest first: `{"items": [{"sku", "saved_at"}]}`.

## `GET /orders/<id>/invoice.pdf`

The invoice for one of the signed-in customer's orders, as a PDF. Answers `404` for an order that
is not theirs.

## `GET /account/addresses`

Every delivery address the signed-in customer saved, newest first: `{"addresses": [...]}`. Checkout
fills in the default one and lets the customer pick another.
