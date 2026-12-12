const el=id=>document.getElementById(id)
async function quote(coupon){
 el('cart').className=''
 const res=await fetch('/api/quote',{method:'POST',body:JSON.stringify({coupon,items:[500,350]})})
 const data=await res.json()
 el('count').textContent='2'
 const unit=n=>'<span class=sym>⦻</span>'+n
 el('saving').innerHTML=data.discount?'−'+unit(data.discount):unit(0)
 el('total').innerHTML=unit(data.total)
 el('pay').style.backgroundColor=data.color
 el('pay').disabled=false
 sessionStorage.setItem('order',JSON.stringify(data))
 el('cart').className=data.discount?'discounted':'ready'
}
el('add').onclick=()=>quote('')
el('apply').onclick=()=>quote(el('code').value)
el('gift').onchange=()=>el('giftState').textContent=el('gift').checked?'Included':'Optional'
el('pay').onclick=()=>location.assign('/receipt.html')
