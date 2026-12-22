// Customer saved addresses (/api/customer/addresses). Requires an app login and the
// CUSTOMER role; every address is scoped to req.auth.userId in the service.
const addressService = require('../services/customerAddress.service');

const listAddresses = async (req, res) => {
  const data = await addressService.list({ userId: req.auth.userId });
  res.json({ success: true, message: 'Your saved addresses', data });
};

const getAddress = async (req, res) => {
  const address = await addressService.get({ userId: req.auth.userId, addressId: req.validated.params.addressId });
  res.json({ success: true, message: 'Saved address', data: { address } });
};

const createAddress = async (req, res) => {
  const address = await addressService.create({ userId: req.auth.userId, data: req.validated.body });
  res.status(201).json({ success: true, message: 'Address saved', data: { address } });
};

const updateAddress = async (req, res) => {
  const address = await addressService.update({
    userId: req.auth.userId,
    addressId: req.validated.params.addressId,
    data: req.validated.body,
  });
  res.json({ success: true, message: 'Address updated', data: { address } });
};

const setDefaultAddress = async (req, res) => {
  const address = await addressService.setDefault({ userId: req.auth.userId, addressId: req.validated.params.addressId });
  res.json({ success: true, message: 'Default address updated', data: { address } });
};

const deleteAddress = async (req, res) => {
  const data = await addressService.remove({ userId: req.auth.userId, addressId: req.validated.params.addressId });
  res.json({ success: true, message: 'Address deleted', data });
};

module.exports = { listAddresses, getAddress, createAddress, updateAddress, setDefaultAddress, deleteAddress };
