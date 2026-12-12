function handle(request) {
  const basket = JSON.parse(request.body)
  const amount = basket.items.reduce((sum, price) => sum + price, 0)
  const discount = basket.coupon === 'SAVE100' ? 100 : 0
  return JSON.stringify({
    total: Math.max(0, amount - discount),
    discount,
    color: '#434459'
  })
}
