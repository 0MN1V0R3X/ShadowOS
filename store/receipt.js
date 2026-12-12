const order=JSON.parse(sessionStorage.getItem('order'))
if(order){
 document.querySelector('#status').textContent='Order confirmed'
 document.querySelector('#paid').textContent='⦻'+order.total
 document.querySelector('#receipt').className='ready'
}
